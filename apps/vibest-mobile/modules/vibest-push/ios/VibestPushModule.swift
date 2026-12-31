import ExpoModulesCore
import Foundation

public final class VibestPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VibestPush")

    AsyncFunction("publicKey") { () throws -> String in
      try PushKeychain.publicKeyBase64()
    }

    AsyncFunction("deviceIdentity") { (linkPrivateKey: Data) throws -> [String: String] in
      let (linkKey, phoneId) = try DevicesCrypto.identity(linkPrivateKey: linkPrivateKey)
      let sealKey = try PushKeychain.publicKeyBase64()
      return ["linkKey": linkKey, "phoneId": phoneId, "sealKey": sealKey]
    }

    AsyncFunction("phoneId") { (linkKeyHex: String) throws -> String in
      try DevicesCrypto.phoneId(linkKeyHex: linkKeyHex)
    }

    AsyncFunction("signRequest") {
      (linkPrivateKey: Data, method: String, path: String, timestamp: Double, body: String) throws -> String in
      try DevicesCrypto.signRequest(
        linkPrivateKey: linkPrivateKey,
        method: method,
        path: path,
        timestamp: Int64(timestamp),
        body: Data(body.utf8)
      )
    }

    AsyncFunction("randomHex") { (byteCount: Int) throws -> String in
      try DevicesCrypto.randomHex(byteCount: byteCount)
    }

    AsyncFunction("pairCommit") {
      (linkKeyHex: String, sealKeyBase64: String, nonceHex: String) throws -> String in
      try DevicesCrypto.pairCommit(linkKeyHex: linkKeyHex, sealKeyBase64: sealKeyBase64, nonceHex: nonceHex)
    }

    AsyncFunction("pairCode") {
      (
        newLinkKeyHex: String,
        newSealKeyBase64: String,
        newNonceHex: String,
        existingLinkKeyHex: String,
        existingSealKeyBase64: String,
        existingNonceHex: String
      ) throws -> String in
      try DevicesCrypto.pairCode(
        newLinkKeyHex: newLinkKeyHex,
        newSealKeyBase64: newSealKeyBase64,
        newNonceHex: newNonceHex,
        existingLinkKeyHex: existingLinkKeyHex,
        existingSealKeyBase64: existingSealKeyBase64,
        existingNonceHex: existingNonceHex
      )
    }

    AsyncFunction("sealBaseLetter") { (json: String, recipientSealKey: String) throws -> String in
      try DevicesCrypto.sealBaseLetter(json: json, recipientSealKeyBase64: recipientSealKey)
    }

    AsyncFunction("sealAuthLetter") { (json: String, recipientSealKey: String) throws -> String in
      let own = try PushKeychain.readOrCreatePrivateKey()
      return try DevicesCrypto.sealAuthLetter(
        json: json,
        recipientSealKeyBase64: recipientSealKey,
        senderPrivateKey: own
      )
    }

    AsyncFunction("letterMode") { (sealed: String) throws -> Int in
      Int(try DevicesCrypto.letterMode(sealed: sealed))
    }

    AsyncFunction("openBaseLetter") { (sealed: String) throws -> String in
      let own = try PushKeychain.readOrCreatePrivateKey()
      return try DevicesCrypto.openBaseLetter(sealed: sealed, recipientPrivateKey: own)
    }

    AsyncFunction("openAuthLetter") { (sealed: String, trustedSealKeys: [String]) throws -> [String: String]? in
      let own = try PushKeychain.readOrCreatePrivateKey()
      guard let opened = try DevicesCrypto.openAuthLetter(
        sealed: sealed,
        recipientPrivateKey: own,
        trustedSenderSealKeys: trustedSealKeys
      ) else {
        return nil
      }
      return ["senderSealKey": opened.senderSealKey, "json": opened.json]
    }

    AsyncFunction("sealRing") { (json: String, recipientSealKey: String) throws -> String in
      try DevicesCrypto.sealRing(json: json, recipientSealKeyBase64: recipientSealKey)
    }

    #if canImport(UIKit)
    AsyncFunction("signInWithApple") { (nonce: String?, requestEmail: Bool) async throws -> [String: String]? in
      let coordinator = await MainActor.run { AppleSignInCoordinator() }
      return try await coordinator.authorize(nonce: nonce, requestEmail: requestEmail)
    }

    View(AppleSignInButtonView.self) {
      Events("onPress")
      Prop("dark") { (view: AppleSignInButtonView, dark: Bool) in
        view.setDark(dark)
      }
      Prop("disabled") { (view: AppleSignInButtonView, disabled: Bool) in
        view.setDisabled(disabled)
      }
    }
    #endif
  }
}
