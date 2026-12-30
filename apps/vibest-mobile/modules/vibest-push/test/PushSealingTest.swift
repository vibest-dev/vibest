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

@main
struct PushSealingTest {
  static func main() throws {
    let fixturePath = CommandLine.arguments.count > 1
      ? CommandLine.arguments[1]
      : "packages/core/fixtures/push-sealed.json"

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
        "environmentId": fixture.payload.environmentId,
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
        "environmentId": fixture.payload.environmentId,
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
        "environmentId": fixture.payload.environmentId,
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
      ["environmentId": fixture.payload.environmentId],
      "grouped userInfo body"
    )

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

    print("PASS: PushSealingTest verified fixture, userInfo body, round-trips, errors, and Info.plist keychain group")
  }
}
