import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        GodwitEngineManager.shared.notifierBridge.configureDelegate()
        GodwitEngineManager.shared.registerBackgroundTasks()

        // Warm up the embedded Go engine immediately on app launch.
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let snapshot = try GodwitEngineManager.shared.ensureStarted()
                NSLog("[Godwit] Embedded Go engine started on 127.0.0.1:%d (v%@)", snapshot.port, snapshot.version)
            } catch {
                NSLog("[Godwit] Failed to start embedded Go engine: %@", error.localizedDescription)
            }
        }

        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        GodwitEngineManager.shared.scheduleNextBackgroundRefreshIfEnabled()

        // Request a brief background task window so the embedded Go engine can
        // switch sync workers to inbox-only, run a passive WAL checkpoint, and
        // release cached heap/SQLite pages cleanly before iOS suspends the process.
        var bgTask: UIBackgroundTaskIdentifier = .invalid
        bgTask = application.beginBackgroundTask(withName: "GodwitBackgroundFlush") {
            GodwitEngineManager.shared.cancelSync()
            if bgTask != .invalid {
                application.endBackgroundTask(bgTask)
                bgTask = .invalid
            }
        }

        DispatchQueue.global(qos: .utility).async {
            GodwitEngineManager.shared.onEnterBackground()
            DispatchQueue.main.async {
                if bgTask != .invalid {
                    application.endBackgroundTask(bgTask)
                    bgTask = .invalid
                }
            }
        }
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        DispatchQueue.global(qos: .userInitiated).async {
            GodwitEngineManager.shared.onEnterForeground()
        }
    }

    func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
        URLCache.shared.removeAllCachedResponses()
        DispatchQueue.global(qos: .utility).async {
            GodwitEngineManager.shared.trimMemory()
        }
    }

    func applicationWillTerminate(_ application: UIApplication) {
        GodwitEngineManager.shared.stop()
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        if url.scheme?.lowercased() == "godwit" {
            DispatchQueue.global(qos: .userInitiated).async {
                try? GodwitEngineManager.shared.handleOAuthCallback(url.absoluteString)
            }
        }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }
}
