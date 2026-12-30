# Push Notifications

End-to-end encrypted push notifications for paired phones without a Vibest account.

## Sealing format

`vibestd` encrypts each notification once per registered phone before sending it to the push relay (`packages/core/src/push/hpke.ts`, `packages/core/src/push/seal.ts`).

### Suite

RFC 9180 HPKE Base mode (`mode = 0x00`):

- **KEM:** `DHKEM(X25519, HKDF-SHA256)` (`0x0020`)
- **KDF:** `HKDF-SHA256` (`0x0001`)
- **AEAD:** `AES-256-GCM` (`0x0002`)
- **`info`:** UTF-8 bytes of `"vibest.push.v1"`
- **`aad`:** empty (`0` bytes)

AES-256-GCM is chosen over ChaCha20-Poly1305 because Bun 1.5.0 WebCrypto provides X25519, HMAC-SHA256, and AES-256-GCM natively, and Apple CryptoKit constructs the matching suite with `HPKE.Ciphersuite(kem: .Curve25519_HKDF_SHA256, kdf: .HKDF_SHA256, aead: .AES_GCM_256)`.

### Plaintext block and padding

The notification payload is JSON:

```json
{
  "title": "Login page",
  "subtitle": "Shop",
  "body": "Three places still use the old page. May I delete it?",
  "environmentId": "11111111-1111-4111-8111-111111111111",
  "projectId": "prj_1111111111110000000000000P",
  "attentionId": "att_1111111111110000000000000A"
}
```

- Single attention item: carries `environmentId`, `projectId`, `attentionId`.
- Single session question, permission, or terminal wait: carries `environmentId`, `projectId`, `sessionId`.
- Multiple open items: `title` is `"<n> questions are waiting"`, `body` is their first lines, and `attentionId`/`sessionId` are omitted so tapping opens Attention.

If the UTF-8 JSON exceeds 2,048 bytes, `body` is cut at a grapheme boundary with `…` (`Text.cut`) to fit. The encoded JSON is padded on the right with ASCII space (`0x20`) to exactly **2,048 bytes**. Because RFC 8259 allows trailing whitespace, standard JSON decoders on both TypeScript and Swift parse the decrypted block directly without custom unpadding.

### Wire encoding

The sealed block concatenates:

1. `enc` — 32-byte ephemeral X25519 public key
2. `ciphertext` — 2,048-byte ciphertext followed by 16-byte AES-256-GCM tag (2,064 bytes)

Total binary size is always **2,096 bytes**, encoded as standard Base64 with padding (**2,796 characters**).

### Shared fixture

`packages/core/fixtures/push-sealed.json` holds one deterministic sealed example with its recipient and ephemeral keys, payload, `sealed` value, and `relayRequest` body. The iOS Notification Service Extension and `apps/push-relay` test against this file.

## Device registration

- Migration `20261230000000_device_push` appends nullable columns `push_token` and `push_public_key` to `device`. Both `NULL` means the phone does not receive push notifications.
- Internal durable facts `device.push.set` (`{ deviceId, type: "apns", token, publicKey }`) and `device.push.removed` (`{ deviceId }`) update the columns; setting an unchanged pair writes no fact.
- `PUT /api/device/{deviceId}/push` (`device.push.set`) and `DELETE /api/device/{deviceId}/push` (`device.push.remove`) admit the user only, stay local (`here: "link"`), fail with `Forbidden` or `DeviceNotFound`, and answer `{ deviceId, name }` without changing `Device`, the event stream, or `PROTOCOL` (75).
