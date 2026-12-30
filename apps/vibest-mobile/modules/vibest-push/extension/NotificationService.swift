import UserNotifications

public final class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var bestAttemptContent: UNMutableNotificationContent?

  public override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    let content = (request.content.mutableCopy() as? UNMutableNotificationContent)
      ?? UNMutableNotificationContent()
    self.bestAttemptContent = content

    if let sealed = content.userInfo["sealed"] as? String,
       let privateKey = try? PushKeychain.readPrivateKey(),
       let payload = try? PushSealing.open(sealed: sealed, privateKey: privateKey) {
      PushSealing.apply(payload, to: content)
    }

    contentHandler(content)
  }

  public override func serviceExtensionTimeWillExpire() {
    if let contentHandler, let bestAttemptContent {
      contentHandler(bestAttemptContent)
    }
  }
}
