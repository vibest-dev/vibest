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

`packages/core/fixtures/push-sealed.json` holds one deterministic sealed example with its recipient and ephemeral keys, payload, `sealed` value, and `relayRequest` body as a fixture for the iOS Notification Service Extension and `apps/push-relay`.

## Device registration

- Migration `20261230000000_device_push` appends nullable columns `push_token` and `push_public_key` to `device`. Both `NULL` means the phone does not receive push notifications.
- Internal durable facts `device.push.set` (`{ deviceId, type: "apns", token, publicKey }`) and `device.push.removed` (`{ deviceId }`) update the columns; setting an unchanged pair writes no fact.
- `PUT /api/device/{deviceId}/push` (`device.push.set`) and `DELETE /api/device/{deviceId}/push` (`device.push.remove`) admit the user only, stay local (`here: "link"`), fail with `Forbidden` or `DeviceNotFound`, and answer `{ deviceId, name }` without changing `Device`, the event stream, or `PROTOCOL` (75).

## Notifier

`PushNotifier` (`packages/server/src/push/notifier.ts`) listens on the local `Bus` and never polls:

- **Triggers:** `project.attention.opened`, `permission.asked`, `form.created`, and a live session entering `status === "blocked"` with no open structured request (`Waits for your answer`). Helpers (subagents) ring too. For the terminal-only case, a session whose execution state is `failed` is left out at both the start and end of the minute; open attention items and structured requests of that session still ring. Updates to an existing attention item, finished turns, failed runs, and inbox messages do not ring.
- **Registered phones:** Checks `Guests.phones` once at startup and refreshes on `device.push.set`, `device.push.removed`, and `device.removed`. When no active phone has push registered, every event returns immediately before taking the lock or reading sessions and requests. When flushing, `Guests.phones` also drops phones idle for 30 days (`Guests.DEVICE_IDLE`).
- **Wait and batching:** The first unrung trigger arms a single one-minute timer (`PUSH_WAIT`). If everything is resolved before the minute elapses, the timer is cancelled and nothing leaves the computer. Otherwise, every open unrung item is sealed into one notification (`"<n> questions are waiting"` when two or more are open) and marked as rung in memory; the next notification cannot fire until at least one minute later.
- **Restart:** The pending one-minute wait and what has already rung are kept in memory only. After a restart, already-open attention items and structured requests do not ring again, while a live session that is still observed as blocked can ring once more.
- **Delivery and gone tokens:** Each registered phone gets its own HPKE-sealed `POST https://push.vibest.dev/apns` request (`{ token, sealed }`). Transient errors (network errors, timeouts, 429, 5xx) retry up to three tries within seconds (1 s, 2 s) before giving up. HTTP `410` (which the relay also returns for APNs `BadDeviceToken`) stops retrying and removes the push registration via `Guests.removePush`.
- **Shared wording:** `askedLine` and `WAITS_FOR_ANSWER` live in `@vibest/schema/asked` (`packages/schema/src/asked.ts`), with `markdownHeading` in `@vibest/schema/text` (`packages/schema/src/text.ts`), shared by `PushNotifier` and `@vibest/state`.
