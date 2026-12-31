import CryptoKit
import Foundation
import Security

public enum DevicesCryptoError: Error, Equatable {
  case invalidKeyLength
  case invalidHex
  case invalidBase64
  case plaintextTooLarge(Int)
  case invalidLetterLength(Int)
  case invalidMode(UInt8)
  case invalidPlaintextLength(Int)
  case invalidUtf8
  case randomFailed(OSStatus)
}

public struct OpenedAuthLetter: Equatable {
  public let senderSealKey: String
  public let json: String

  public init(senderSealKey: String, json: String) {
    self.senderSealKey = senderSealKey
    self.json = json
  }
}

public enum DevicesCrypto {
  public static let letterModeBase: UInt8 = 0x01
  public static let letterModeAuth: UInt8 = 0x02
  public static let letterPlaintextBytes = 4047
  public static let letterEncBytes = 32
  public static let letterTagBytes = 16
  public static let letterTotalBytes = 1 + letterEncBytes + letterPlaintextBytes + letterTagBytes
  public static let letterInfo = Data("vibest.letter.v1".utf8)
  public static let ringPlaintextBytes = 2048
  public static let ringInfo = Data("vibest.push.v1".utf8)
  public static let ciphersuite = HPKE.Ciphersuite(
    kem: .Curve25519_HKDF_SHA256,
    kdf: .HKDF_SHA256,
    aead: .AES_GCM_256
  )

  private static let hexDigits = Array("0123456789abcdef".utf8)

  public static func encodeHex(_ data: Data) -> String {
    var out = [UInt8]()
    out.reserveCapacity(data.count * 2)
    for byte in data {
      out.append(hexDigits[Int(byte >> 4)])
      out.append(hexDigits[Int(byte & 0x0f)])
    }
    return String(decoding: out, as: UTF8.self)
  }

  public static func decodeHex(_ hex: String, expectedBytes: Int) throws -> Data {
    let bytes = Array(hex.utf8)
    guard bytes.count == expectedBytes * 2 else {
      throw DevicesCryptoError.invalidHex
    }
    var out = Data(capacity: expectedBytes)
    var index = 0
    while index < bytes.count {
      guard let hi = hexNibble(bytes[index]), let lo = hexNibble(bytes[index + 1]) else {
        throw DevicesCryptoError.invalidHex
      }
      out.append((hi << 4) | lo)
      index += 2
    }
    return out
  }

  public static func decodeBase64(_ text: String, expectedBytes: Int) throws -> Data {
    guard let data = Data(base64Encoded: text) else {
      throw DevicesCryptoError.invalidBase64
    }
    guard data.count == expectedBytes else {
      throw DevicesCryptoError.invalidKeyLength
    }
    return data
  }

  public static func identity(linkPrivateKey: Data) throws -> (linkKey: String, phoneId: String) {
    guard linkPrivateKey.count == 32 else {
      throw DevicesCryptoError.invalidKeyLength
    }
    let key = try Curve25519.Signing.PrivateKey(rawRepresentation: linkPrivateKey)
    let pub = key.publicKey.rawRepresentation
    return (encodeHex(pub), encodeHex(Data(SHA256.hash(data: pub))))
  }

  public static func phoneId(linkKeyHex: String) throws -> String {
    let raw = try decodeHex(linkKeyHex, expectedBytes: 32)
    return encodeHex(Data(SHA256.hash(data: raw)))
  }

  public static func signRequest(
    linkPrivateKey: Data,
    method: String,
    path: String,
    timestamp: Int64,
    body: Data
  ) throws -> String {
    guard linkPrivateKey.count == 32 else {
      throw DevicesCryptoError.invalidKeyLength
    }
    let key = try Curve25519.Signing.PrivateKey(rawRepresentation: linkPrivateKey)
    let phoneId = encodeHex(Data(SHA256.hash(data: key.publicKey.rawRepresentation)))
    let bodyHash = encodeHex(Data(SHA256.hash(data: body)))
    let signingText = "vibest-account-v1\n\(method.uppercased())\n\(path)\n\(timestamp)\n\(bodyHash)"
    let sig = try key.signature(for: Data(signingText.utf8))
    let encodedSig = sig
      .base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    return "Ed25519 \(phoneId).\(timestamp).\(encodedSig)"
  }

  public static func randomHex(byteCount: Int) throws -> String {
    guard byteCount > 0 && byteCount <= 64 else {
      throw DevicesCryptoError.invalidKeyLength
    }
    var bytes = [UInt8](repeating: 0, count: byteCount)
    let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
    guard status == errSecSuccess else {
      throw DevicesCryptoError.randomFailed(status)
    }
    return encodeHex(Data(bytes))
  }

  public static func pairCommit(
    linkKeyHex: String,
    sealKeyBase64: String,
    nonceHex: String
  ) throws -> String {
    let linkKey = try decodeHex(linkKeyHex, expectedBytes: 32)
    let sealKey = try decodeBase64(sealKeyBase64, expectedBytes: 32)
    let nonce = try decodeHex(nonceHex, expectedBytes: 32)
    var input = Data("vibest.pair.commit.v1".utf8)
    input.append(0x00)
    input.append(linkKey)
    input.append(sealKey)
    input.append(nonce)
    return encodeHex(Data(SHA256.hash(data: input)))
  }

  public static func pairCode(
    newLinkKeyHex: String,
    newSealKeyBase64: String,
    newNonceHex: String,
    existingLinkKeyHex: String,
    existingSealKeyBase64: String,
    existingNonceHex: String
  ) throws -> String {
    var input = Data("vibest.pair.code.v1".utf8)
    input.append(0x00)
    input.append(try decodeHex(newLinkKeyHex, expectedBytes: 32))
    input.append(try decodeBase64(newSealKeyBase64, expectedBytes: 32))
    input.append(try decodeHex(newNonceHex, expectedBytes: 32))
    input.append(try decodeHex(existingLinkKeyHex, expectedBytes: 32))
    input.append(try decodeBase64(existingSealKeyBase64, expectedBytes: 32))
    input.append(try decodeHex(existingNonceHex, expectedBytes: 32))
    let digest = Array(SHA256.hash(data: input))
    let value = (UInt32(digest[0]) << 24)
      | (UInt32(digest[1]) << 16)
      | (UInt32(digest[2]) << 8)
      | UInt32(digest[3])
    let digits = String(format: "%06u", value % 1_000_000)
    let mid = digits.index(digits.startIndex, offsetBy: 3)
    return "\(digits[..<mid]) \(digits[mid...])"
  }

  public static func sealBaseLetter(
    json: String,
    recipientSealKeyBase64: String
  ) throws -> String {
    let padded = try padPlaintext(json, size: letterPlaintextBytes)
    let recipient = try Curve25519.KeyAgreement.PublicKey(
      rawRepresentation: decodeBase64(recipientSealKeyBase64, expectedBytes: 32)
    )
    var sender = try HPKE.Sender(
      recipientKey: recipient,
      ciphersuite: ciphersuite,
      info: letterInfo
    )
    let ciphertext = try sender.seal(padded, authenticating: Data([letterModeBase]))
    var out = Data(capacity: letterTotalBytes)
    out.append(letterModeBase)
    out.append(sender.encapsulatedKey)
    out.append(ciphertext)
    return out.base64EncodedString()
  }

  public static func sealAuthLetter(
    json: String,
    recipientSealKeyBase64: String,
    senderPrivateKey: Curve25519.KeyAgreement.PrivateKey
  ) throws -> String {
    let padded = try padPlaintext(json, size: letterPlaintextBytes)
    let recipient = try Curve25519.KeyAgreement.PublicKey(
      rawRepresentation: decodeBase64(recipientSealKeyBase64, expectedBytes: 32)
    )
    var sender = try HPKE.Sender(
      recipientKey: recipient,
      ciphersuite: ciphersuite,
      info: letterInfo,
      authenticatedBy: senderPrivateKey
    )
    let ciphertext = try sender.seal(padded, authenticating: Data([letterModeAuth]))
    var out = Data(capacity: letterTotalBytes)
    out.append(letterModeAuth)
    out.append(sender.encapsulatedKey)
    out.append(ciphertext)
    return out.base64EncodedString()
  }

  public static func letterMode(sealed: String) throws -> UInt8 {
    let bytes = try decodeLetterBytes(sealed)
    let mode = bytes[0]
    guard mode == letterModeBase || mode == letterModeAuth else {
      throw DevicesCryptoError.invalidMode(mode)
    }
    return mode
  }

  public static func openBaseLetter(
    sealed: String,
    recipientPrivateKey: Curve25519.KeyAgreement.PrivateKey
  ) throws -> String {
    let bytes = try decodeLetterBytes(sealed)
    guard bytes[0] == letterModeBase else {
      throw DevicesCryptoError.invalidMode(bytes[0])
    }
    let enc = Data(bytes[1..<(1 + letterEncBytes)])
    let ciphertext = Data(bytes[(1 + letterEncBytes)...])
    var recipient = try HPKE.Recipient(
      privateKey: recipientPrivateKey,
      ciphersuite: ciphersuite,
      info: letterInfo,
      encapsulatedKey: enc
    )
    let plaintext = try recipient.open(ciphertext, authenticating: Data([letterModeBase]))
    guard plaintext.count == letterPlaintextBytes else {
      throw DevicesCryptoError.invalidPlaintextLength(plaintext.count)
    }
    return try trimTrailingSpaces(plaintext)
  }

  public static func openAuthLetter(
    sealed: String,
    recipientPrivateKey: Curve25519.KeyAgreement.PrivateKey,
    trustedSenderSealKeys: [String]
  ) throws -> OpenedAuthLetter? {
    let bytes = try decodeLetterBytes(sealed)
    guard bytes[0] == letterModeAuth else {
      throw DevicesCryptoError.invalidMode(bytes[0])
    }
    let enc = Data(bytes[1..<(1 + letterEncBytes)])
    let ciphertext = Data(bytes[(1 + letterEncBytes)...])
    let aad = Data([letterModeAuth])

    for keyBase64 in trustedSenderSealKeys {
      guard let raw = try? decodeBase64(keyBase64, expectedBytes: 32),
            let senderPublicKey = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: raw) else {
        continue
      }
      guard var recipient = try? HPKE.Recipient(
        privateKey: recipientPrivateKey,
        ciphersuite: ciphersuite,
        info: letterInfo,
        encapsulatedKey: enc,
        authenticatedBy: senderPublicKey
      ) else {
        continue
      }
      guard let plaintext = try? recipient.open(ciphertext, authenticating: aad),
            plaintext.count == letterPlaintextBytes,
            let json = try? trimTrailingSpaces(plaintext) else {
        continue
      }
      return OpenedAuthLetter(senderSealKey: keyBase64, json: json)
    }

    return nil
  }

  public static func sealRing(
    json: String,
    recipientSealKeyBase64: String
  ) throws -> String {
    let padded = try padPlaintext(json, size: ringPlaintextBytes)
    let recipient = try Curve25519.KeyAgreement.PublicKey(
      rawRepresentation: decodeBase64(recipientSealKeyBase64, expectedBytes: 32)
    )
    var sender = try HPKE.Sender(
      recipientKey: recipient,
      ciphersuite: ciphersuite,
      info: ringInfo
    )
    let ciphertext = try sender.seal(padded)
    var out = Data(capacity: letterEncBytes + ringPlaintextBytes + letterTagBytes)
    out.append(sender.encapsulatedKey)
    out.append(ciphertext)
    return out.base64EncodedString()
  }

  private static func decodeLetterBytes(_ sealed: String) throws -> Data {
    guard let bytes = Data(base64Encoded: sealed) else {
      throw DevicesCryptoError.invalidBase64
    }
    guard bytes.count == letterTotalBytes else {
      throw DevicesCryptoError.invalidLetterLength(bytes.count)
    }
    return bytes
  }

  private static func padPlaintext(_ json: String, size: Int) throws -> Data {
    let encoded = Data(json.utf8)
    guard encoded.count <= size else {
      throw DevicesCryptoError.plaintextTooLarge(encoded.count)
    }
    var padded = Data(repeating: 0x20, count: size)
    padded.replaceSubrange(0..<encoded.count, with: encoded)
    return padded
  }

  private static func trimTrailingSpaces(_ data: Data) throws -> String {
    var trimmed = data
    while trimmed.last == 0x20 {
      trimmed.removeLast()
    }
    guard let text = String(data: trimmed, encoding: .utf8) else {
      throw DevicesCryptoError.invalidUtf8
    }
    return text
  }

  private static func hexNibble(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 48...57: return byte - 48
    case 97...102: return byte - 87
    case 65...70: return byte - 55
    default: return nil
    }
  }
}
