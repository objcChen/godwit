import Foundation
import UserNotifications
import GodwitCore

/// Real iOS local notification bridge implementing gomobile `godwitmobile.NotifierBridge`.
@objc public final class GodwitNotifierBridge: NSObject, GodwitmobileNotifierBridgeProtocol, UNUserNotificationCenterDelegate {

    public func configureDelegate() {
        UNUserNotificationCenter.current().delegate = self
    }

    public func requestPermission(completion: @escaping (Bool) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
            DispatchQueue.main.async {
                completion(granted)
            }
        }
    }

    public func notifyNewMail(
        _ accountID: Int64,
        messageID: Int64,
        sender: String?,
        subject: String?,
        snippet: String?
    ) {
        let content = UNMutableNotificationContent()
        let senderText = (sender?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? sender!.trimmingCharacters(in: .whitespacesAndNewlines)
            : "Godwit"
        content.title = senderText
        if let subjectText = subject?.trimmingCharacters(in: .whitespacesAndNewlines), !subjectText.isEmpty {
            content.subtitle = subjectText
        }
        content.body = snippet?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        content.sound = .default
        content.threadIdentifier = "godwit-account-\(accountID)"
        content.userInfo = [
            "accountId": accountID,
            "messageId": messageID,
        ]

        let identifier = "godwit-mail-\(accountID)-\(messageID)"
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            if let error = error {
                NSLog("[GodwitNotifierBridge] Failed to post notification %@: %@", identifier, error.localizedDescription)
            }
        }
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound, .badge])
    }
}
