import CryptoKit
import Foundation
import Security

public enum PushKeychainError: Error, Equatable {
  case keychain(OSStatus)
  case invalidStoredKey
}

public enum PushKeychain {
  public static let service = "dev.vibest.mobile.push"
  public static let account = "hpke-x25519-private-key"
  public static let mainBundleIdentifier = "dev.vibest.mobile"
  public static let sharedGroupSuffix = "dev.vibest.mobile.push"

  private static let probeService = "dev.vibest.mobile.push.probe"
  private static let probeAccount = "access-group"
  private static let lock = NSLock()
  private static var cachedAccessGroup: String?

  public static func resolveAccessGroup(from defaultGroup: String) -> String {
    if defaultGroup.hasSuffix(sharedGroupSuffix) {
      return defaultGroup
    }
    if defaultGroup.hasSuffix(mainBundleIdentifier) {
      let prefix = String(defaultGroup.dropLast(mainBundleIdentifier.count))
      return prefix + sharedGroupSuffix
    }
    return sharedGroupSuffix
  }

  public static func publicKeyBase64(accessGroup: String? = nil) throws -> String {
    if let existing = try readPrivateKey(accessGroup: accessGroup) {
      return existing.publicKey.rawRepresentation.base64EncodedString()
    }

    let created = Curve25519.KeyAgreement.PrivateKey()
    let group = accessGroup ?? sharedAccessGroup()
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecValueData as String: created.rawRepresentation,
    ]
    if let group {
      query[kSecAttrAccessGroup as String] = group
    }

    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem, let existing = try readPrivateKey(accessGroup: accessGroup) {
      return existing.publicKey.rawRepresentation.base64EncodedString()
    }
    guard status == errSecSuccess else {
      throw PushKeychainError.keychain(status)
    }

    return created.publicKey.rawRepresentation.base64EncodedString()
  }

  public static func readPrivateKey(
    accessGroup: String? = nil
  ) throws -> Curve25519.KeyAgreement.PrivateKey? {
    let group = accessGroup ?? sharedAccessGroup()
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let group {
      query[kSecAttrAccessGroup as String] = group
    }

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

  private static func sharedAccessGroup() -> String? {
    lock.lock()
    defer { lock.unlock() }

    if let cachedAccessGroup {
      return cachedAccessGroup
    }

    let baseQuery: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: probeService,
      kSecAttrAccount as String: probeAccount,
    ]

    var lookup = baseQuery
    lookup[kSecReturnAttributes as String] = true

    var result: CFTypeRef?
    var status = SecItemCopyMatching(lookup as CFDictionary, &result)
    var createdProbe = false

    if status == errSecItemNotFound {
      var add = baseQuery
      add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      add[kSecValueData as String] = Data()
      status = SecItemAdd(add as CFDictionary, nil)
      if status == errSecSuccess {
        createdProbe = true
        status = SecItemCopyMatching(lookup as CFDictionary, &result)
      }
    }

    if createdProbe {
      SecItemDelete(baseQuery as CFDictionary)
    }

    guard status == errSecSuccess,
          let attributes = result as? [String: Any],
          let defaultGroup = attributes[kSecAttrAccessGroup as String] as? String else {
      return nil
    }

    let resolved = resolveAccessGroup(from: defaultGroup)
    cachedAccessGroup = resolved
    return resolved
  }
}
