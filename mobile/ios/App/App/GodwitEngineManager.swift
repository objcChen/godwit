import Foundation
import Security
import BackgroundTasks
import GodwitCore

/// Manages the singleton embedded Go mobile engine, Keychain/Notifier bridges,
/// and iOS BGAppRefreshTask scheduling.
public final class GodwitEngineManager {
    public static let shared = GodwitEngineManager()
    public static let backgroundRefreshIdentifier = "email.godwit.mobile.refresh"

    private static let bgSyncEnabledKey = "godwit.bgSync.enabled"
    private static let bgSyncIntervalKey = "godwit.bgSync.intervalMinutes"

    private let lock = NSLock()
    private let syncQueue = DispatchQueue(label: "email.godwit.mobile.sync", qos: .utility)

    private var engine: GodwitmobileEngine?
    private var boundPort: Int = 0
    private var bearerToken: String = ""
    private var backgroundTaskRegistered = false

    public let keychainBridge = GodwitKeychainBridge()
    public let notifierBridge = GodwitNotifierBridge()

    public struct ConnectionSnapshot {
        public let port: Int
        public let token: String
        public let version: String
    }

    private init() {}

    public var dataDir: String {
        let fm = FileManager.default
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fm.temporaryDirectory
        let dir = base.appendingPathComponent("Godwit", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.path
    }

    public var cacheDir: String {
        let fm = FileManager.default
        let base = fm.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? fm.temporaryDirectory
        let dir = base.appendingPathComponent("Godwit", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.path
    }

    private static func generateRandomHexToken(byteCount: Int = 32) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        if status != errSecSuccess {
            for i in 0..<byteCount {
                bytes[i] = UInt8.random(in: 0...255)
            }
        }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    @discardableResult
    public func ensureStarted() throws -> ConnectionSnapshot {
        lock.lock()
        defer { lock.unlock() }

        if let existing = engine, boundPort > 0 {
            return ConnectionSnapshot(
                port: boundPort,
                token: bearerToken,
                version: existing.version()
            )
        }

        guard let newEngine = GodwitmobileNewEngine() else {
            throw NSError(
                domain: "email.godwit.mobile.engine",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Failed to allocate GodwitmobileEngine"]
            )
        }

        let token = bearerToken.isEmpty ? Self.generateRandomHexToken(byteCount: 32) : bearerToken
        var port: Int = 0
        try newEngine.start(
            dataDir,
            cacheDir: cacheDir,
            token: token,
            keyring: keychainBridge,
            notifier: notifierBridge,
            ret0_: &port
        )

        self.engine = newEngine
        self.boundPort = port
        self.bearerToken = token

        return ConnectionSnapshot(
            port: port,
            token: token,
            version: newEngine.version()
        )
    }

    public func stop() {
        lock.lock()
        let activeEngine = engine
        engine = nil
        boundPort = 0
        lock.unlock()

        try? activeEngine?.stop()
    }

    public func handleOAuthCallback(_ rawURL: String) throws {
        _ = try ensureStarted()
        lock.lock()
        let activeEngine = engine
        lock.unlock()
        guard let activeEngine = activeEngine else {
            throw NSError(
                domain: "email.godwit.mobile.engine",
                code: -2,
                userInfo: [NSLocalizedDescriptionKey: "Engine not running"]
            )
        }
        try activeEngine.handleOAuthCallback(rawURL)
    }

    public func syncNow() throws -> [String: Any] {
        _ = try ensureStarted()
        lock.lock()
        let activeEngine = engine
        lock.unlock()
        guard let activeEngine = activeEngine else {
            throw NSError(
                domain: "email.godwit.mobile.engine",
                code: -2,
                userInfo: [NSLocalizedDescriptionKey: "Engine not running"]
            )
        }

        var error: NSError?
        let jsonString = activeEngine.syncNow(&error)
        if let error = error {
            throw error
        }

        guard let data = jsonString.data(using: .utf8),
              let parsed = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return [
                "syncedAccounts": 0,
                "newMessages": 0,
                "items": [],
                "errors": [],
            ]
        }
        return parsed
    }

    // MARK: - Background Sync (BGAppRefreshTask)

    public func registerBackgroundTasks() {
        lock.lock()
        let alreadyRegistered = backgroundTaskRegistered
        backgroundTaskRegistered = true
        lock.unlock()

        guard !alreadyRegistered else { return }

        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: Self.backgroundRefreshIdentifier,
            using: nil
        ) { [weak self] task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self?.handleBackgroundRefresh(task: refreshTask)
        }
    }

    public func configureBackgroundSync(enabled: Bool, intervalMinutes: Int) -> Bool {
        let clampedMinutes = max(15, intervalMinutes)
        let defaults = UserDefaults.standard
        defaults.set(enabled, forKey: Self.bgSyncEnabledKey)
        defaults.set(clampedMinutes, forKey: Self.bgSyncIntervalKey)

        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.backgroundRefreshIdentifier)

        guard enabled else {
            return false
        }

        return submitBackgroundRefreshRequest(intervalMinutes: clampedMinutes)
    }

    public func scheduleNextBackgroundRefreshIfEnabled() {
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: Self.bgSyncEnabledKey) else { return }
        let interval = max(15, defaults.integer(forKey: Self.bgSyncIntervalKey))
        _ = submitBackgroundRefreshRequest(intervalMinutes: interval)
    }

    private func submitBackgroundRefreshRequest(intervalMinutes: Int) -> Bool {
        let request = BGAppRefreshTaskRequest(identifier: Self.backgroundRefreshIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: TimeInterval(max(15, intervalMinutes) * 60))
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch {
            NSLog("[GodwitEngineManager] BGTaskScheduler submit note: %@", error.localizedDescription)
            #if targetEnvironment(simulator)
            // BGTaskScheduler is unavailable on Simulator; return true so config persists cleanly.
            return true
            #else
            return false
            #endif
        }
    }

    private func handleBackgroundRefresh(task: BGAppRefreshTask) {
        scheduleNextBackgroundRefreshIfEnabled()

        var expired = false
        task.expirationHandler = {
            expired = true
        }

        syncQueue.async { [weak self] in
            guard let self = self, !expired else {
                task.setTaskCompleted(success: false)
                return
            }
            do {
                _ = try self.syncNow()
                task.setTaskCompleted(success: !expired)
            } catch {
                NSLog("[GodwitEngineManager] Background sync failed: %@", error.localizedDescription)
                task.setTaskCompleted(success: false)
            }
        }
    }
}
