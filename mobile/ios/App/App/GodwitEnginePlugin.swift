import Foundation
import UIKit
import AuthenticationServices
import Capacitor

@objc(GodwitEnginePlugin)
public class GodwitEnginePlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "GodwitEnginePlugin"
    public let jsName = "GodwitEngine"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getConnectionInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startOAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestNotificationPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configureBackgroundSync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncNow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAppInfo", returnType: CAPPluginReturnPromise),
    ]

    private var activeAuthSession: ASWebAuthenticationSession?

    @objc func getConnectionInfo(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let snapshot = try GodwitEngineManager.shared.ensureStarted()
                call.resolve([
                    "port": snapshot.port,
                    "token": snapshot.token,
                    "platform": "ios",
                    "version": snapshot.version,
                ])
            } catch {
                call.reject("Failed to start Godwit engine: \(error.localizedDescription)", nil, error)
            }
        }
    }

    @objc func startOAuth(_ call: CAPPluginCall) {
        guard let authUrlString = call.getString("authUrl"),
              let authUrl = URL(string: authUrlString) else {
            call.reject("Missing or invalid authUrl")
            return
        }
        let callbackScheme = call.getString("callbackScheme") ?? "godwit"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }

            let session = ASWebAuthenticationSession(
                url: authUrl,
                callbackURLScheme: callbackScheme
            ) { [weak self] callbackURL, error in
                self?.activeAuthSession = nil

                if let callbackURL = callbackURL {
                    let urlStr = callbackURL.absoluteString
                    DispatchQueue.global(qos: .userInitiated).async {
                        do {
                            try GodwitEngineManager.shared.handleOAuthCallback(urlStr)
                            call.resolve(["callbackUrl": urlStr])
                        } catch {
                            call.reject("OAuth callback handling failed: \(error.localizedDescription)", nil, error)
                        }
                    }
                    return
                }

                if let authError = error as? ASWebAuthenticationSessionError,
                   authError.code == .canceledLogin {
                    // When OAuth completes via the in-process loopback listener
                    // (http://localhost:<port>/callback), the user closes the sheet
                    // after seeing the completion page. Resolve cleanly so AwaitOAuth
                    // determines the authoritative outcome.
                    call.resolve(["callbackUrl": ""])
                    return
                }

                if let error = error {
                    call.reject("OAuth session failed: \(error.localizedDescription)", nil, error)
                } else {
                    call.resolve(["callbackUrl": ""])
                }
            }

            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.activeAuthSession = session

            if !session.start() {
                self.activeAuthSession = nil
                call.reject("Unable to start ASWebAuthenticationSession")
            }
        }
    }

    @objc func requestNotificationPermission(_ call: CAPPluginCall) {
        GodwitEngineManager.shared.notifierBridge.requestPermission { granted in
            call.resolve(["granted": granted])
        }
    }

    @objc func configureBackgroundSync(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        let intervalMinutes = call.getInt("intervalMinutes") ?? 15
        let scheduled = GodwitEngineManager.shared.configureBackgroundSync(
            enabled: enabled,
            intervalMinutes: intervalMinutes
        )
        call.resolve(["scheduled": scheduled])
    }

    @objc func syncNow(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let result = try GodwitEngineManager.shared.syncNow()
                call.resolve(result)
            } catch {
                call.reject("Sync failed: \(error.localizedDescription)", nil, error)
            }
        }
    }

    @objc func shareFile(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), !path.isEmpty else {
            call.reject("Missing file path")
            return
        }

        let fileURL = path.hasPrefix("file://")
            ? (URL(string: path) ?? URL(fileURLWithPath: path))
            : URL(fileURLWithPath: path)

        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            call.reject("File does not exist at path: \(fileURL.path)")
            return
        }

        let title = call.getString("title")

        DispatchQueue.main.async { [weak self] in
            guard let viewController = self?.bridge?.viewController else {
                call.reject("No active view controller to present share sheet")
                return
            }

            var items: [Any] = [fileURL]
            if let title = title, !title.isEmpty {
                items.append(title)
            }

            let activityVC = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let popover = activityVC.popoverPresentationController {
                popover.sourceView = viewController.view
                popover.sourceRect = CGRect(
                    x: viewController.view.bounds.midX,
                    y: viewController.view.bounds.midY,
                    width: 0,
                    height: 0
                )
                popover.permittedArrowDirections = []
            }

            viewController.present(activityVC, animated: true) {
                call.resolve()
            }
        }
    }

    @objc func getAppInfo(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "1.46.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        call.resolve([
            "version": version,
            "build": build,
            "dataDir": GodwitEngineManager.shared.dataDir,
            "cacheDir": GodwitEngineManager.shared.cacheDir,
        ])
    }

    // MARK: - ASWebAuthenticationPresentationContextProviding

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = bridge?.viewController?.view.window {
            return window
        }
        for scene in UIApplication.shared.connectedScenes {
            if let windowScene = scene as? UIWindowScene,
               let keyWindow = windowScene.windows.first(where: { $0.isKeyWindow }) ?? windowScene.windows.first {
                return keyWindow
            }
        }
        return ASPresentationAnchor()
    }
}
