# Your Devices

Wire protocol for optional Sign in with Apple and letting a person's phones and tablets share their computers through `apps/account` (`account.vibest.dev`). The server only stores which phones belong to one person and carries 4,096-byte sealed letters between them; it never seals anything, never learns any computer, and cannot let a device in.

## Keys on each phone

- **`linkKey`**: 32-byte Ed25519 public key (64 lowercase hex digits), derived from the phone's keychain iroh key (`vibest.key`, CryptoKit `Curve25519.Signing.PrivateKey(rawRepresentation:)`). Computers know the phone by this key.
- **`phoneId`**: `SHA-256(raw 32-byte linkKey)` in lowercase hex (64 digits). Passed as `ASAuthorizationAppleIDRequest.nonce` at sign-in and stored as `phone.id`.
- **`sealKey`**: 32-byte X25519 public key (44-character standard Base64 ending with `=`), shared with [push notifications](push-notifications.md).

## Request signature

Every phone call to `account.vibest.dev` carries no session token and no cookie. Instead it sends:

```
Authorization: Ed25519 <phoneId>.<timestamp>.<signature>
```

- `<phoneId>` — 64 lowercase hex digits
- `<timestamp>` — Unix seconds as ASCII decimal digits (accepted within ±300 s of server time)
- `<signature>` — Base64url without padding (86 characters) of the 64-byte Ed25519 signature over five UTF-8 lines joined by single LF (`0x0a`), with no trailing LF:

```
vibest-account-v1
<METHOD>
<PATH>
<TIMESTAMP>
<BODY_SHA256_HEX>
```

`<METHOD>` is uppercase (`GET`, `POST`, `PATCH`, `DELETE`), `<PATH>` is the URL pathname (e.g. `/phones`), and `<BODY_SHA256_HEX>` is the SHA-256 of the raw request body bytes in lowercase hex (for an empty body, `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).

On `POST /signin`, the server verifies the signature against `linkKey` in the body and checks `Apple identityToken.nonce == phoneId`. On every later call it looks up `phone.link_key` by `phoneId`.

## Routes

| Route                       | Auth                              | Request                                                                                                                                            | Response                                                                                                                                                                          |
| --------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /signin`              | Phone sig + Apple `identityToken` | `{ identityToken, linkKey, sealKey, pushToken?, news? }` (`email` is read from `identityToken` only when `news: true`)                             | `200 { personId, phoneId, news }`                                                                                                                                                 |
| `GET /phones`               | Phone sig                         | empty                                                                                                                                              | `200 { phones: [{ id, linkKey, sealKey, canRing, seenOn }], letters: [{ id, sealed }] }` — deletes returned letters atomically; reading alone does not renew `seen_on`            |
| `POST /phones/:id/letters`  | Phone sig                         | `{ sealed, ring? }` (`sealed`: 5,464-char standard Base64 of the 4,096-byte letter; `ring`: optional 2,796-char standard Base64 push notification) | `201 { id }` — without `ring` nothing rings; with `ring` and a stored `push_token`, forwards `{ token, sealed: ring }` to `push.vibest.dev/apns` and clears `push_token` on `410` |
| `PATCH /phone`              | Phone sig                         | `{ pushToken?: string \| null, news?: false }`                                                                                                     | `200 { seenOn, canRing }` (`seenOn` advances at most once every 7 days)                                                                                                           |
| `DELETE /phones/:id`        | Phone sig                         | empty                                                                                                                                              | `204` (removes phone and its letters)                                                                                                                                             |
| `DELETE /account`           | Phone sig                         | `{ authorizationCode }` (fresh Apple code; server exchanges it, checks `id_token.sub` matches this person, and revokes at Apple first)             | `204` (deletes person, phones, and letters)                                                                                                                                       |
| `POST /apple/notifications` | Apple JWS                         | `{ payload }` (`consent-revoked` and `account-deleted` delete person; `email-disabled` clears `email` and `news_on`)                               | `200`                                                                                                                                                                             |
| `GET` / `POST /unsubscribe` | HMAC `token`                      | `?token=<personId>.<base64url(HMAC-SHA256)>` (or form body on `POST`)                                                                              | `200` `text/plain; charset=utf-8` `"News switched off."` (`400` `"Invalid link."`)                                                                                                |

Opening the app sends `PATCH /phone` so `seen_on` renews when 7 days have passed (and updates `pushToken` if changed); `GET /phones` alone never renews `seen_on`.

A nightly run (`0 3 * * *` UTC) deletes phones with `seen_on <= today - 30 days` (cascading their letters) and persons with no phones and no news.

## Ringing a phone

Only the new device's first `pair.commit` request includes `ring`; replies and later `computers` letters omit `ring` and never ring. The sending phone seals the notification itself with the target phone's `sealKey` from `GET /phones` using the `vibest.push.v1` format ([push-notifications.md](push-notifications.md)), producing the 2,796-character `ring` string. Today's computer notification payload is defined in `packages/core/src/push/seal.ts`; the app adds `"screen": "devices"` so tapping opens _Your devices_:

```json
{ "title": "Vibest", "body": "A new device wants your computers", "screen": "devices" }
```

## Letter format

Every letter is always `1 + 32 + 4,047 + 16 = 4,096` bytes (`5,464`-character standard Base64 ending with `==`). Letters use a fresh RFC 9180 HPKE context per letter with the same suite as [push notifications](push-notifications.md):

- **Suite:** `DHKEM(X25519, HKDF-SHA256)` (`0x0020`), `HKDF-SHA256` (`0x0001`), `AES-256-GCM` (`0x0002`) — CryptoKit `HPKE.Ciphersuite(kem: .Curve25519_HKDF_SHA256, kdf: .HKDF_SHA256, aead: .AES_GCM_256)`
- **`info`:** UTF-8 bytes of `"vibest.letter.v1"`
- **`aad`:** byte `[0, 1)` alone (`Data([mode])`), binding the mode so a base-mode letter cannot be replayed as authenticated
- **Plaintext:** UTF-8 JSON right-padded with ASCII space (`0x20`) to **4,047 bytes**

Half-open byte ranges (end left out):

- `[0, 1)` — mode byte on the wire: `0x01` (HPKE Base mode `0x00`, pairing only) or `0x02` (HPKE Auth mode `0x02`, trusted peers only)
- `[1, 33)` — `enc` (32-byte ephemeral X25519 public key)
- `[33, 4096)` — `ciphertext` (4,047-byte ciphertext + 16-byte AES-256-GCM tag = 4,063 bytes)

For `0x02` letters, the sender creates a new `HPKE.Sender(recipientKey: peerSealKey, ciphersuite:, info:, authenticatedBy: ownSealPrivateKey)` and calls `seal(plaintext, authenticating: Data([0x02]))`. The recipient tries a new `HPKE.Recipient(privateKey: ownSealPrivateKey, ciphersuite:, info:, encapsulatedKey: enc, authenticatedBy: trustedPeer.sealKey)` with `open(ciphertext, authenticating: Data([0x02]))` against each locally saved trusted peer (never against untrusted keys from `GET /phones`). Letters that fail authentication or arrive with mode `0x01` for `computers` are ignored.

## Letting a new phone in

The new device N and an existing device E verify each other's keys through a commit-reveal six-digit check over `0x01` letters before trusting each other. All key and nonce inputs below are raw 32-byte values; each label is UTF-8 followed by one zero byte (`0x00`); digests and `pairId` (16 random bytes) are lowercase hex.

```
commit(linkKey, sealKey, nonce) = hex(SHA-256("vibest.pair.commit.v1" || 0x00 || linkKey || sealKey || nonce))

H    = SHA-256("vibest.pair.code.v1" || 0x00 || linkKey_N || sealKey_N || nonce_N || linkKey_E || sealKey_E || nonce_E)
code = uint32_be(H[0, 4)) % 1_000_000   (six zero-padded decimal digits, shown as "481 207")
```

The new phone's display `name` comes from the phone itself (the same `Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone")` sliced to 80 characters used by QR pairing in `apps/vibest-mobile/src/connect.tsx`), carried inside its encrypted `pair.reveal` letter so the server never sees it.

1. **N -> E (`0x01`, `pair.commit`, with `ring`):** After signing in and reading `GET /phones`, N picks a fresh 32-byte `nonce_N` and 16-byte `pairId` per existing phone and sends:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_N>", "commit": "<commit_N>" }
   ```
   When `canRing` is true, N attaches `ring` sealed for E's `sealKey`. Neither device has revealed its nonce.
2. **E -> N (`0x01`, `pair.commit`):** When the person opens Vibest on E, E picks a fresh 32-byte `nonce_E`, keeps `(pairId, phoneId_N, commit_N, nonce_E)`, and replies using N's `sealKey` from `GET /phones`:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_E>", "commit": "<commit_E>" }
   ```
   Both sides are now committed before either reveals its nonce, limiting a server in the middle to one guess in a million.
3. **N -> E (`0x01`, `pair.reveal`):** Only after receiving `pair.commit` for `pairId`, N sends:
   ```json
   {
     "type": "pair.reveal",
     "pairId": "...",
     "from": "<phoneId_N>",
     "name": "iPad",
     "linkKey": "<64 hex>",
     "sealKey": "<44 base64>",
     "nonce": "<64 hex>"
   }
   ```
4. **E -> N (`0x01`, `pair.reveal`):** E checks `SHA-256(linkKey_N) == phoneId_N` and `commit(linkKey_N, sealKey_N, nonce_N) == commit_N` (aborting on mismatch), then sends its own `pair.reveal` with `linkKey_E`, `sealKey_E`, and `nonce_E` (`name` omitted). N checks `phoneId_E` and `commit_E` the same way.
5. **Confirm:** Both devices show `code`. Only when the person taps _Allow_ on E and _Same number_ on N does each save the other's `(phoneId, linkKey, sealKey)` as a locally trusted peer. Because `GET /phones` deletes letters on fetch, if E's `0x02` `computers` letter reaches N before _Same number_ is tapped, N keeps unopened `0x02` letters locally until _Same number_ saves E's trusted `sealKey` and then opens them. Once a `pairId` is finished or cancelled, ignore further letters for that `pairId` without blocking a later device starting a new `pairId`.
6. **E -> N (`0x02`, `computers`):** After _Allow_, E calls `device.add` (`POST /api/device` with `{ publicKey: linkKey_N, name }`) on each reachable computer and sends one or more `0x02` letters carrying the `deviceId` returned by `device.add` (_Remove_ and _Forget_ need it) and each computer's `relays` with the home relay first:
   ```json
   {
     "type": "computers",
     "computers": [
       {
         "environmentId": "11111111-1111-4111-8111-111111111111",
         "deviceId": "22222222-2222-4222-8222-222222222222",
         "name": "studio",
         "publicKey": "<64 hex>",
         "relays": ["https://home.relay.example/", "https://other.relay.example/"]
       }
     ]
   }
   ```
   N connects to each computer over iroh. Offline computers are added via `device.add` when E next reaches them and sent in a later `0x02` `computers` letter.
7. **Later computers:** Whenever a phone scans a new computer, it calls `device.add` for each locally trusted peer still present in `GET /phones` and sends each a `0x02` `computers` letter (without `ring`).

## Shared fixture

`packages/core/fixtures/your-devices.json` holds one worked example with fixed keys (keys, nonces, commits, six-digit code, one `0x01` letter, one `0x02` letter, and one signed `POST /phones/:id/letters` request) verified by `apps/account` and reused by mobile app tests.
