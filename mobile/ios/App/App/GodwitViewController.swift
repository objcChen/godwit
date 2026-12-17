import UIKit
import Capacitor

/// Custom SPA router that avoids Capacitor 6's `URL(fileURLWithPath: "")` CWD bug
/// on iOS 26.5 where an empty path inherits the `.app` bundle's path extension.
public struct GodwitRouter: Router {
    public init() {}
    public var basePath: String = ""

    public func route(for path: String) -> String {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed == "/" {
            return basePath + "/index.html"
        }

        let normalized = trimmed.hasPrefix("/") ? trimmed : "/" + trimmed
        let lastSegment = (normalized as NSString).lastPathComponent
        let ext = (lastSegment as NSString).pathExtension
        if ext.isEmpty {
            return basePath + "/index.html"
        }

        return basePath + normalized
    }
}

/// Custom Capacitor bridge view controller that registers the local `GodwitEngine` plugin
/// and installs `GodwitRouter`.
class GodwitViewController: CAPBridgeViewController {
    override open func router() -> Router {
        return GodwitRouter()
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(GodwitEnginePlugin())
    }

    override open func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        URLCache.shared.removeAllCachedResponses()
        DispatchQueue.global(qos: .utility).async {
            GodwitEngineManager.shared.trimMemory()
        }
    }
}
