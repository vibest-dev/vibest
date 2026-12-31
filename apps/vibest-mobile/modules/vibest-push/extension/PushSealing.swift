import CryptoKit
import Foundation
#if canImport(UserNotifications)
import UserNotifications
#endif

public struct PushPayload: Decodable, Equatable {
  public let title: String
  public let subtitle: String?
  public let body: String
  public let environmentId: String?
  public let projectId: String?
  public let attentionId: String?
  public let sessionId: String?
  public let screen: String?

  public init(
    title: String,
    subtitle: String? = nil,
    body: String,
    environmentId: String? = nil,
    projectId: String? = nil,
    attentionId: String? = nil,
    sessionId: String? = nil,
    screen: String? = nil
  ) {
    self.title = title
    self.subtitle = subtitle
    self.body = body
    self.environmentId = environmentId
    self.projectId = projectId
    self.attentionId = attentionId
    self.sessionId = sessionId
    self.screen = screen
  }
}

public enum PushSealingError: Error, Equatable {
  case invalidBase64
  case invalidLength(Int)
  case invalidPlaintextLength(Int)
  case invalidPayload
}

public enum PushSealing {
  public static let encBytes = 32
  public static let plaintextBytes = 2048
  public static let tagBytes = 16
  public static let sealedBytes = encBytes + plaintextBytes + tagBytes
  public static let info = Data("vibest.push.v1".utf8)
  public static let ciphersuite = HPKE.Ciphersuite(
    kem: .Curve25519_HKDF_SHA256,
    kdf: .HKDF_SHA256,
    aead: .AES_GCM_256
  )

  public static func open(
    sealed: String,
    privateKey: Curve25519.KeyAgreement.PrivateKey
  ) throws -> PushPayload {
    guard let combined = Data(base64Encoded: sealed) else {
      throw PushSealingError.invalidBase64
    }
    guard combined.count == sealedBytes else {
      throw PushSealingError.invalidLength(combined.count)
    }

    let enc = Data(combined.prefix(encBytes))
    let ciphertext = Data(combined.dropFirst(encBytes))
    var recipient = try HPKE.Recipient(
      privateKey: privateKey,
      ciphersuite: ciphersuite,
      info: info,
      encapsulatedKey: enc
    )
    let plaintext = try recipient.open(ciphertext)
    guard plaintext.count == plaintextBytes else {
      throw PushSealingError.invalidPlaintextLength(plaintext.count)
    }

    let payload = try JSONDecoder().decode(PushPayload.self, from: plaintext)
    let isComputer = payload.environmentId != nil && payload.screen == nil
    let isDevices = payload.environmentId == nil && payload.screen == "devices"
    guard isComputer || isDevices else {
      throw PushSealingError.invalidPayload
    }

    return payload
  }

  public static func userInfoBody(for payload: PushPayload) -> [String: String] {
    if let screen = payload.screen {
      return ["screen": screen]
    }
    var body: [String: String] = [:]
    if let environmentId = payload.environmentId {
      body["environmentId"] = environmentId
    }
    if let projectId = payload.projectId {
      body["projectId"] = projectId
    }
    if let attentionId = payload.attentionId {
      body["attentionId"] = attentionId
    }
    if let sessionId = payload.sessionId {
      body["sessionId"] = sessionId
    }
    return body
  }

  #if canImport(UserNotifications)
  public static func apply(_ payload: PushPayload, to content: UNMutableNotificationContent) {
    content.title = payload.title
    content.subtitle = payload.subtitle ?? ""
    content.body = payload.body
    var userInfo = content.userInfo
    userInfo.removeValue(forKey: "sealed")
    userInfo["body"] = userInfoBody(for: payload)
    content.userInfo = userInfo
  }
  #endif
}
