import CryptoKit
import Foundation
import UserNotifications

struct SealedFixture: Decodable {
  struct Recipient: Decodable {
    let privateKey: String
    let publicKey: String
  }

  struct RelayRequest: Decodable {
    let token: String
    let sealed: String
  }

  let info: String
  let plaintextBytes: Int
  let sealedLength: Int
  let recipient: Recipient
  let payload: PushPayload
  let sealed: String
  let relayRequest: RelayRequest
}

struct YourDevicesFixture: Decodable {
  struct Device: Decodable {
    let name: String
    let linkPrivateKey: String
    let linkKey: String
    let phoneId: String
    let sealPrivateKey: String
    let sealKey: String
    let nonce: String
    let commit: String
  }

  struct Pairing: Decodable {
    let pairId: String
    let digits: String
    let formatted: String
  }

  struct BasePayload: Decodable, Equatable {
    let type: String
    let pairId: String
    let from: String
    let commit: String
  }

  struct BaseLetter: Decodable {
    let mode: UInt8
    let payload: BasePayload
    let sealed: String
  }

  struct ComputerEntry: Decodable, Equatable {
    let environmentId: String
    let deviceId: String
    let senderDeviceId: String
    let name: String
    let publicKey: String
    let relays: [String]
  }

  struct AuthPayload: Decodable, Equatable {
    let type: String
    let name: String
    let computers: [ComputerEntry]
  }

  struct AuthLetter: Decodable {
    let mode: UInt8
    let payload: AuthPayload
    let sealed: String
  }

  struct Ring: Decodable {
    let sealedLength: Int
    let payload: PushPayload
    let sealed: String
  }

  struct SignedRequest: Decodable {
    let method: String
    let path: String
    let timestamp: Int64
    let body: String
    let bodySha256: String
    let signingText: String
    let authorization: String
  }

  let letterBase64Length: Int
  let newDevice: Device
  let existingDevice: Device
  let pairing: Pairing
  let baseLetter: BaseLetter
  let authLetter: AuthLetter
  let ring: Ring
  let signedRequest: SignedRequest
}

private func fail(_ message: String) -> Never {
  fputs("FAIL: \(message)\n", stderr)
  exit(1)
}

private func assertEqual<T: Equatable>(_ actual: T, _ expected: T, _ label: String) {
  if actual != expected {
    fail("\(label): expected \(expected), got \(actual)")
  }
}

private func assertThrows(_ label: String, _ block: () throws -> Void) {
  do {
    try block()
  } catch {
    return
  }
  fail("\(label): expected error, succeeded")
}

private func decodeBase64Url(_ text: String, expectedBytes: Int, _ label: String) -> Data {
  var standard = text
    .replacingOccurrences(of: "-", with: "+")
    .replacingOccurrences(of: "_", with: "/")
  let remainder = standard.count % 4
  if remainder != 0 {
    standard.append(String(repeating: "=", count: 4 - remainder))
  }
  guard let data = Data(base64Encoded: standard), data.count == expectedBytes else {
    fail("\(label): invalid base64url length")
  }
  return data
}

private func sealForTest(_ payload: [String: String], recipientPublicKey: Curve25519.KeyAgreement.PublicKey) throws -> String {
  let encoded = try JSONSerialization.data(withJSONObject: payload, options: [])
  var padded = Data(repeating: 0x20, count: PushSealing.plaintextBytes)
  padded.replaceSubrange(0..<encoded.count, with: encoded)

  var sender = try HPKE.Sender(
    recipientKey: recipientPublicKey,
    ciphersuite: PushSealing.ciphersuite,
    info: PushSealing.info
  )
  let ciphertext = try sender.seal(padded)
  var combined = Data()
  combined.append(sender.encapsulatedKey)
  combined.append(ciphertext)
  return combined.base64EncodedString()
}

private func verifyYourDevicesFixture(path: String) throws {
  let data = try Data(contentsOf: URL(fileURLWithPath: path))
  let fixture = try JSONDecoder().decode(YourDevicesFixture.self, from: data)

  let newLinkPriv = try DevicesCrypto.decodeHex(fixture.newDevice.linkPrivateKey, expectedBytes: 32)
  let existingLinkPriv = try DevicesCrypto.decodeHex(fixture.existingDevice.linkPrivateKey, expectedBytes: 32)

  let newId = try DevicesCrypto.identity(linkPrivateKey: newLinkPriv)
  assertEqual(newId.linkKey, fixture.newDevice.linkKey, "newDevice linkKey")
  assertEqual(newId.phoneId, fixture.newDevice.phoneId, "newDevice phoneId")
  assertEqual(try DevicesCrypto.phoneId(linkKeyHex: fixture.newDevice.linkKey), fixture.newDevice.phoneId, "newDevice phoneId helper")

  let existingId = try DevicesCrypto.identity(linkPrivateKey: existingLinkPriv)
  assertEqual(existingId.linkKey, fixture.existingDevice.linkKey, "existingDevice linkKey")
  assertEqual(existingId.phoneId, fixture.existingDevice.phoneId, "existingDevice phoneId")

  let newSealPriv = try Curve25519.KeyAgreement.PrivateKey(
    rawRepresentation: DevicesCrypto.decodeBase64(fixture.newDevice.sealPrivateKey, expectedBytes: 32)
  )
  let existingSealPriv = try Curve25519.KeyAgreement.PrivateKey(
    rawRepresentation: DevicesCrypto.decodeBase64(fixture.existingDevice.sealPrivateKey, expectedBytes: 32)
  )
  assertEqual(newSealPriv.publicKey.rawRepresentation.base64EncodedString(), fixture.newDevice.sealKey, "newDevice sealKey")
  assertEqual(existingSealPriv.publicKey.rawRepresentation.base64EncodedString(), fixture.existingDevice.sealKey, "existingDevice sealKey")

  assertEqual(
    try DevicesCrypto.pairCommit(
      linkKeyHex: fixture.newDevice.linkKey,
      sealKeyBase64: fixture.newDevice.sealKey,
      nonceHex: fixture.newDevice.nonce
    ),
    fixture.newDevice.commit,
    "newDevice commit"
  )
  assertEqual(
    try DevicesCrypto.pairCommit(
      linkKeyHex: fixture.existingDevice.linkKey,
      sealKeyBase64: fixture.existingDevice.sealKey,
      nonceHex: fixture.existingDevice.nonce
    ),
    fixture.existingDevice.commit,
    "existingDevice commit"
  )

  let code = try DevicesCrypto.pairCode(
    newLinkKeyHex: fixture.newDevice.linkKey,
    newSealKeyBase64: fixture.newDevice.sealKey,
    newNonceHex: fixture.newDevice.nonce,
    existingLinkKeyHex: fixture.existingDevice.linkKey,
    existingSealKeyBase64: fixture.existingDevice.sealKey,
    existingNonceHex: fixture.existingDevice.nonce
  )
  assertEqual(code, fixture.pairing.formatted, "pairCode")

  let newSigningKey = try Curve25519.Signing.PrivateKey(rawRepresentation: newLinkPriv)
  assertEqual(
    DevicesCrypto.encodeHex(Data(SHA256.hash(data: Data(fixture.signedRequest.body.utf8)))),
    fixture.signedRequest.bodySha256,
    "signedRequest bodySha256"
  )

  let auth = try DevicesCrypto.signRequest(
    linkPrivateKey: newLinkPriv,
    method: fixture.signedRequest.method,
    path: fixture.signedRequest.path,
    timestamp: fixture.signedRequest.timestamp,
    body: Data(fixture.signedRequest.body.utf8)
  )
  let expectedPrefix = "Ed25519 \(fixture.newDevice.phoneId).\(fixture.signedRequest.timestamp)."
  assertEqual(auth.hasPrefix(expectedPrefix), true, "signedRequest authorization prefix")
  let generatedSigB64 = String(auth.dropFirst(expectedPrefix.count))
  assertEqual(generatedSigB64.count, 86, "signedRequest generated signature length")
  let generatedSig = decodeBase64Url(generatedSigB64, expectedBytes: 64, "signedRequest generated signature")
  let signingData = Data(fixture.signedRequest.signingText.utf8)
  assertEqual(
    newSigningKey.publicKey.isValidSignature(generatedSig, for: signingData),
    true,
    "signedRequest generated signature verifies"
  )
  assertEqual(
    newSigningKey.publicKey.isValidSignature(generatedSig, for: Data("tampered".utf8)),
    false,
    "signedRequest generated signature rejects tampered message"
  )

  assertEqual(
    fixture.signedRequest.authorization.hasPrefix(expectedPrefix),
    true,
    "fixture authorization prefix"
  )
  let fixtureSigB64 = String(fixture.signedRequest.authorization.dropFirst(expectedPrefix.count))
  let fixtureSig = decodeBase64Url(fixtureSigB64, expectedBytes: 64, "fixture signature")
  assertEqual(
    newSigningKey.publicKey.isValidSignature(fixtureSig, for: signingData),
    true,
    "fixture signature verifies with CryptoKit"
  )

  assertEqual(fixture.baseLetter.sealed.count, fixture.letterBase64Length, "baseLetter length")
  assertEqual(try DevicesCrypto.letterMode(sealed: fixture.baseLetter.sealed), DevicesCrypto.letterModeBase, "baseLetter mode")
  let openedBaseJson = try DevicesCrypto.openBaseLetter(
    sealed: fixture.baseLetter.sealed,
    recipientPrivateKey: existingSealPriv
  )
  let openedBase = try JSONDecoder().decode(YourDevicesFixture.BasePayload.self, from: Data(openedBaseJson.utf8))
  assertEqual(openedBase, fixture.baseLetter.payload, "opened baseLetter payload")

  assertEqual(fixture.authLetter.sealed.count, fixture.letterBase64Length, "authLetter length")
  assertEqual(try DevicesCrypto.letterMode(sealed: fixture.authLetter.sealed), DevicesCrypto.letterModeAuth, "authLetter mode")
  let openedAuth = try DevicesCrypto.openAuthLetter(
    sealed: fixture.authLetter.sealed,
    recipientPrivateKey: newSealPriv,
    trustedSenderSealKeys: [fixture.existingDevice.sealKey]
  )
  guard let openedAuth else {
    fail("expected authLetter to open with trusted existingDevice sealKey")
  }
  assertEqual(openedAuth.senderSealKey, fixture.existingDevice.sealKey, "authLetter senderSealKey")
  let openedAuthPayload = try JSONDecoder().decode(YourDevicesFixture.AuthPayload.self, from: Data(openedAuth.json.utf8))
  assertEqual(openedAuthPayload, fixture.authLetter.payload, "opened authLetter payload")

  let stranger = Curve25519.KeyAgreement.PrivateKey()
  let strangerKey = stranger.publicKey.rawRepresentation.base64EncodedString()
  assertEqual(
    try DevicesCrypto.openAuthLetter(
      sealed: fixture.authLetter.sealed,
      recipientPrivateKey: newSealPriv,
      trustedSenderSealKeys: []
    ),
    nil,
    "authLetter ignored when no trusted keys"
  )
  assertEqual(
    try DevicesCrypto.openAuthLetter(
      sealed: fixture.authLetter.sealed,
      recipientPrivateKey: newSealPriv,
      trustedSenderSealKeys: [strangerKey]
    ),
    nil,
    "authLetter ignored for stranger"
  )

  assertThrows("open base letter as auth") {
    _ = try DevicesCrypto.openAuthLetter(
      sealed: fixture.baseLetter.sealed,
      recipientPrivateKey: existingSealPriv,
      trustedSenderSealKeys: [fixture.newDevice.sealKey]
    )
  }
  assertThrows("open auth letter as base") {
    _ = try DevicesCrypto.openBaseLetter(
      sealed: fixture.authLetter.sealed,
      recipientPrivateKey: newSealPriv
    )
  }

  assertEqual(fixture.ring.sealed.count, fixture.ring.sealedLength, "ring sealed length")
  let openedRing = try PushSealing.open(sealed: fixture.ring.sealed, privateKey: existingSealPriv)
  assertEqual(openedRing, fixture.ring.payload, "opened ring payload")

  let ringContent = UNMutableNotificationContent()
  ringContent.title = "Vibest"
  ringContent.body = "An agent needs you"
  ringContent.userInfo = ["sealed": fixture.ring.sealed]
  PushSealing.apply(openedRing, to: ringContent)
  assertEqual(ringContent.title, "Vibest", "ring content title")
  assertEqual(ringContent.subtitle, "", "ring content subtitle")
  assertEqual(ringContent.body, "A new device wants your computers", "ring content body")
  assertEqual(ringContent.userInfo["sealed"] == nil, true, "ring sealed removed")
  assertEqual(ringContent.userInfo["body"] as? [String: String], ["screen": "devices"], "ring userInfo body")

  let roundTripBase = try DevicesCrypto.sealBaseLetter(
    json: "{\"type\":\"pair.commit\",\"pairId\":\"aa\"}",
    recipientSealKeyBase64: fixture.existingDevice.sealKey
  )
  assertEqual(roundTripBase.count, fixture.letterBase64Length, "roundTripBase length")
  assertEqual(
    try DevicesCrypto.openBaseLetter(sealed: roundTripBase, recipientPrivateKey: existingSealPriv),
    "{\"type\":\"pair.commit\",\"pairId\":\"aa\"}",
    "roundTripBase open"
  )

  let roundTripAuth = try DevicesCrypto.sealAuthLetter(
    json: "{\"type\":\"computers\",\"name\":\"iPhone\",\"computers\":[]}",
    recipientSealKeyBase64: fixture.newDevice.sealKey,
    senderPrivateKey: existingSealPriv
  )
  assertEqual(roundTripAuth.count, fixture.letterBase64Length, "roundTripAuth length")
  let roundTripAuthOpened = try DevicesCrypto.openAuthLetter(
    sealed: roundTripAuth,
    recipientPrivateKey: newSealPriv,
    trustedSenderSealKeys: [strangerKey, fixture.existingDevice.sealKey]
  )
  assertEqual(
    roundTripAuthOpened,
    OpenedAuthLetter(
      senderSealKey: fixture.existingDevice.sealKey,
      json: "{\"type\":\"computers\",\"name\":\"iPhone\",\"computers\":[]}"
    ),
    "roundTripAuth open"
  )

  let roundTripRing = try DevicesCrypto.sealRing(
    json: "{\"title\":\"Vibest\",\"body\":\"A new device wants your computers\",\"screen\":\"devices\"}",
    recipientSealKeyBase64: fixture.existingDevice.sealKey
  )
  assertEqual(roundTripRing.count, fixture.ring.sealedLength, "roundTripRing length")
  assertEqual(
    try PushSealing.open(sealed: roundTripRing, privateKey: existingSealPriv),
    fixture.ring.payload,
    "roundTripRing open"
  )
}

@main
struct PushSealingTest {
  static func main() throws {
    let fixturePath = CommandLine.arguments.count > 1
      ? CommandLine.arguments[1]
      : "packages/core/fixtures/push-sealed.json"
    let devicesFixturePath = CommandLine.arguments.count > 2
      ? CommandLine.arguments[2]
      : "packages/core/fixtures/your-devices.json"

    let fixtureData = try Data(contentsOf: URL(fileURLWithPath: fixturePath))
    let fixture = try JSONDecoder().decode(SealedFixture.self, from: fixtureData)

    assertEqual(fixture.info, "vibest.push.v1", "fixture info")
    assertEqual(fixture.plaintextBytes, PushSealing.plaintextBytes, "fixture plaintextBytes")
    assertEqual(fixture.sealed.count, fixture.sealedLength, "fixture sealed length")

    guard let rawPrivateKey = Data(base64Encoded: fixture.recipient.privateKey) else {
      fail("invalid recipient privateKey base64")
    }
    let privateKey = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: rawPrivateKey)
    assertEqual(
      privateKey.publicKey.rawRepresentation.base64EncodedString(),
      fixture.recipient.publicKey,
      "derived recipient public key"
    )

    let opened = try PushSealing.open(sealed: fixture.sealed, privateKey: privateKey)
    assertEqual(opened, fixture.payload, "opened fixture payload")

    let openedRelay = try PushSealing.open(sealed: fixture.relayRequest.sealed, privateKey: privateKey)
    assertEqual(openedRelay, fixture.payload, "opened relayRequest payload")

    let content = UNMutableNotificationContent()
    content.title = "Vibest"
    content.body = "An agent needs you"
    content.userInfo = ["sealed": fixture.sealed]
    PushSealing.apply(opened, to: content)

    assertEqual(content.title, "Login page", "content title")
    assertEqual(content.subtitle, "Shop", "content subtitle")
    assertEqual(content.body, "Three places still use the old page. May I delete it?", "content body")
    assertEqual(content.userInfo["sealed"] == nil, true, "sealed removed from userInfo")
    assertEqual(
      content.userInfo["body"] as? [String: String],
      [
        "environmentId": fixture.payload.environmentId!,
        "projectId": fixture.payload.projectId!,
        "attentionId": fixture.payload.attentionId!,
      ],
      "userInfo body for expo-notifications"
    )

    let generated = Curve25519.KeyAgreement.PrivateKey()
    let sessionSealed = try sealForTest(
      [
        "title": "Spec writer",
        "subtitle": "vibest",
        "body": "May I run the migration?",
        "environmentId": fixture.payload.environmentId!,
        "projectId": fixture.payload.projectId!,
        "sessionId": "ses_1111111111110000000000000S",
      ],
      recipientPublicKey: generated.publicKey
    )
    let sessionOpened = try PushSealing.open(sealed: sessionSealed, privateKey: generated)
    assertEqual(sessionOpened.sessionId, "ses_1111111111110000000000000S", "sessionId")
    assertEqual(sessionOpened.attentionId, nil, "session attentionId nil")

    let groupedSealed = try sealForTest(
      [
        "title": "10 questions are waiting",
        "body": "Approve the spec?",
        "environmentId": fixture.payload.environmentId!,
      ],
      recipientPublicKey: generated.publicKey
    )
    let groupedOpened = try PushSealing.open(sealed: groupedSealed, privateKey: generated)
    let groupedContent = UNMutableNotificationContent()
    PushSealing.apply(groupedOpened, to: groupedContent)
    assertEqual(groupedContent.title, "10 questions are waiting", "grouped title")
    assertEqual(groupedContent.subtitle, "", "grouped subtitle empty")
    assertEqual(
      groupedContent.userInfo["body"] as? [String: String],
      ["environmentId": fixture.payload.environmentId!],
      "grouped userInfo body"
    )

    let invalidSealed = try sealForTest(
      [
        "title": "Vibest",
        "body": "Missing route",
      ],
      recipientPublicKey: generated.publicKey
    )
    assertThrows("payload missing both environmentId and screen") {
      _ = try PushSealing.open(sealed: invalidSealed, privateKey: generated)
    }

    let wrongKey = Curve25519.KeyAgreement.PrivateKey()
    assertThrows("wrong key") {
      _ = try PushSealing.open(sealed: fixture.sealed, privateKey: wrongKey)
    }

    var tampered = Data(base64Encoded: fixture.sealed)!
    tampered[tampered.count - 1] ^= 0xff
    assertThrows("tampered ciphertext") {
      _ = try PushSealing.open(sealed: tampered.base64EncodedString(), privateKey: privateKey)
    }

    assertThrows("invalid base64") {
      _ = try PushSealing.open(sealed: "not base64!!!", privateKey: privateKey)
    }

    assertThrows("short payload") {
      _ = try PushSealing.open(sealed: Data(repeating: 0, count: 64).base64EncodedString(), privateKey: privateKey)
    }

    assertEqual(
      try PushKeychain.accessGroup(from: [PushKeychain.accessGroupInfoKey: "ABC1234567.dev.vibest.mobile.push"]),
      "ABC1234567.dev.vibest.mobile.push",
      "accessGroup from Info.plist with team prefix"
    )
    assertEqual(
      try PushKeychain.accessGroup(from: [PushKeychain.accessGroupInfoKey: "dev.vibest.mobile.push"]),
      "dev.vibest.mobile.push",
      "accessGroup from Info.plist without prefix"
    )
    assertThrows("missing accessGroup in Info.plist") {
      _ = try PushKeychain.accessGroup(from: [:])
    }
    assertThrows("empty accessGroup in Info.plist") {
      _ = try PushKeychain.accessGroup(from: [PushKeychain.accessGroupInfoKey: ""])
    }
    assertThrows("unexpanded accessGroup macro in Info.plist") {
      _ = try PushKeychain.accessGroup(from: [PushKeychain.accessGroupInfoKey: "$(AppIdentifierPrefix)dev.vibest.mobile.push"])
    }

    try verifyYourDevicesFixture(path: devicesFixturePath)

    print("PASS: PushSealingTest verified push-sealed.json, your-devices.json, ring, letters, digits, signatures, and keychain group")
  }
}
