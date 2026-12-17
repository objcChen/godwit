import Foundation
import Security
import GodwitCore

/// Real iOS Keychain bridge implementing gomobile `godwitmobile.KeyringBridge`.
@objc public final class GodwitKeychainBridge: NSObject, GodwitmobileKeyringBridgeProtocol {
    public static let secretNotFoundSentinel = "GODWIT_SECRET_NOT_FOUND"
    private let keychainService = "email.godwit.mobile"
    private let errorDomain = "email.godwit.mobile.keyring"

    private func accountKey(service: String?, user: String?) -> String {
        let svc = (service?.isEmpty == false) ? service! : "default"
        let usr = user ?? ""
        return "\(svc):\(usr)"
    }

    private func notFoundError() -> NSError {
        return NSError(
            domain: errorDomain,
            code: Int(errSecItemNotFound),
            userInfo: [NSLocalizedDescriptionKey: Self.secretNotFoundSentinel]
        )
    }

    public func get(_ service: String?, user: String?, error: NSErrorPointer) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: accountKey(service: service, user: user),
            kSecReturnData as String: kCFBooleanTrue as Any,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound {
            error?.pointee = notFoundError()
            return ""
        }
        guard status == errSecSuccess else {
            error?.pointee = NSError(
                domain: NSOSStatusErrorDomain,
                code: Int(status),
                userInfo: [NSLocalizedDescriptionKey: "Keychain read failed (OSStatus \(status))"]
            )
            return ""
        }
        guard let data = item as? Data, let secret = String(data: data, encoding: .utf8) else {
            error?.pointee = NSError(
                domain: errorDomain,
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Keychain entry is not valid UTF-8"]
            )
            return ""
        }
        return secret
    }

    public func set(_ service: String?, user: String?, secret: String?) throws {
        let data = Data((secret ?? "").utf8)
        let key = accountKey(service: service, user: user)

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
        ]

        let attributesToUpdate: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]

        let updateStatus = SecItemUpdate(query as CFDictionary, attributesToUpdate as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }

        if updateStatus == errSecItemNotFound {
            var addQuery = query
            addQuery[kSecValueData as String] = data
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
            guard addStatus == errSecSuccess else {
                throw NSError(
                    domain: NSOSStatusErrorDomain,
                    code: Int(addStatus),
                    userInfo: [NSLocalizedDescriptionKey: "Keychain write failed (OSStatus \(addStatus))"]
                )
            }
            return
        }

        throw NSError(
            domain: NSOSStatusErrorDomain,
            code: Int(updateStatus),
            userInfo: [NSLocalizedDescriptionKey: "Keychain update failed (OSStatus \(updateStatus))"]
        )
    }

    public func delete(_ service: String?, user: String?) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: accountKey(service: service, user: user),
        ]

        let status = SecItemDelete(query as CFDictionary)
        if status == errSecItemNotFound {
            throw notFoundError()
        }
        guard status == errSecSuccess else {
            throw NSError(
                domain: NSOSStatusErrorDomain,
                code: Int(status),
                userInfo: [NSLocalizedDescriptionKey: "Keychain delete failed (OSStatus \(status))"]
            )
        }
    }
}
