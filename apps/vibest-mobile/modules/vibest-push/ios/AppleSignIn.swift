#if canImport(UIKit)
import AuthenticationServices
import ExpoModulesCore
import UIKit

@MainActor
final class AppleSignInCoordinator: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  private static var active: [ObjectIdentifier: AppleSignInCoordinator] = [:]
  private var continuation: CheckedContinuation<[String: String]?, Error>?

  func authorize(nonce: String?, requestEmail: Bool) async throws -> [String: String]? {
    try await withCheckedThrowingContinuation { continuation in
      self.continuation = continuation
      Self.active[ObjectIdentifier(self)] = self

      let request = ASAuthorizationAppleIDProvider().createRequest()
      request.requestedScopes = requestEmail ? [.email] : []
      if let nonce, !nonce.isEmpty {
        request.nonce = nonce
      }

      let controller = ASAuthorizationController(authorizationRequests: [request])
      controller.delegate = self
      controller.presentationContextProvider = self
      controller.performRequests()
    }
  }

  private func finish(_ result: Result<[String: String]?, Error>) {
    Self.active.removeValue(forKey: ObjectIdentifier(self))
    guard let pending = continuation else { return }
    continuation = nil
    pending.resume(with: result)
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    for scene in scenes where scene.activationState == .foregroundActive {
      if let key = scene.windows.first(where: { $0.isKeyWindow }) {
        return key
      }
      if let first = scene.windows.first {
        return first
      }
    }
    if let fallback = scenes.first?.windows.first {
      return fallback
    }
    return UIWindow()
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
          let identityData = credential.identityToken,
          let identityToken = String(data: identityData, encoding: .utf8),
          let codeData = credential.authorizationCode,
          let authorizationCode = String(data: codeData, encoding: .utf8) else {
      finish(.failure(NSError(domain: "VibestAppleSignIn", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "Apple did not return sign-in credentials.",
      ])))
      return
    }
    finish(.success([
      "identityToken": identityToken,
      "authorizationCode": authorizationCode,
    ]))
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithError error: Error
  ) {
    if let authError = error as? ASAuthorizationError, authError.code == .canceled {
      finish(.success(nil))
      return
    }
    finish(.failure(error))
  }
}

final class AppleSignInButtonView: ExpoView {
  let onPress = EventDispatcher()
  private var button: ASAuthorizationAppleIDButton?
  private var isDark = false
  private var isDisabled = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    rebuildButton()
  }

  func setDark(_ dark: Bool) {
    guard isDark != dark else { return }
    isDark = dark
    rebuildButton()
  }

  func setDisabled(_ disabled: Bool) {
    isDisabled = disabled
    button?.isEnabled = !disabled
    button?.alpha = disabled ? 0.55 : 1.0
  }

  private func rebuildButton() {
    button?.removeFromSuperview()
    let next = ASAuthorizationAppleIDButton(
      authorizationButtonType: .signIn,
      authorizationButtonStyle: isDark ? .white : .black
    )
    next.isEnabled = !isDisabled
    next.alpha = isDisabled ? 0.55 : 1.0
    next.addTarget(self, action: #selector(handlePress), for: .touchUpInside)
    addSubview(next)
    button = next
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    button?.frame = bounds
    button?.cornerRadius = bounds.height / 2
  }

  @objc private func handlePress() {
    onPress([:])
  }
}
#endif
