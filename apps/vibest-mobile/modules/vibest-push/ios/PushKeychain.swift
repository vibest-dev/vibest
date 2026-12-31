import CryptoKit
import Foundation
import Security

public enum PushKeychainError: Error, Equatable {
  case missingAccessGroup
  case keychain(OSStatus)
  case invalidStoredKey
}

public enum PushKeychain {
  public static let service = "dev.vibest.mobile.push"
  public static let account = "hpke-x25519-private-key"
  public static let accessGroupInfoKey = "VibestPushKeychainGroup"

  public static func accessGroup(from info: [String: Any]?) throws -> String {
    guard let value = info?[accessGroupInfoKey] as? String,
          !value.isEmpty,
          !value.contains("$(") else {
      throw PushKeychainError.missingAccessGroup
    }
    return value
  }

  public static func readOrCreatePrivateKey(
    accessGroup: String? = nil
  ) throws -> Curve25519.KeyAgreement.PrivateKey {
    let group = try accessGroup ?? Self.accessGroup(from: Bundle.main.infoDictionary)

    if let existing = try readPrivateKey(accessGroup: group) {
      return existing
    }

    let created = Curve25519.KeyAgreement.PrivateKey()
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: group,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecValueData as String: created.rawRepresentation,
    ]

    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem, let existing = try readPrivateKey(accessGroup: group) {
      return existing
    }
    guard status == errSecSuccess else {
      throw PushKeychainError.keychain(status)
    }

    return created
  }

  public static func publicKeyBase64(accessGroup: String? = nil) throws -> String {
    try readOrCreatePrivateKey(accessGroup: accessGroup).publicKey.rawRepresentation.base64EncodedString()
  }

  public static func readPrivateKey(
    accessGroup: String? = nil
  ) throws -> Curve25519.KeyAgreement.PrivateKey? {
    let group = try accessGroup ?? Self.accessGroup(from: Bundle.main.infoDictionary)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: group,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]

    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess else {
      throw PushKeychainError.keychain(status)
    }
    guard let data = result as? Data else {
      throw PushKeychainError.invalidStoredKey
    }

    return try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: data)
  }
}
