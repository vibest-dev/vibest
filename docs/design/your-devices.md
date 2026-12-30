# Your Devices

Wire protocol for optional Sign in with Apple and letting a person's phones and tablets share their computers through `apps/account` (`account.vibest.dev`). The server only stores which phones belong to one person and carries 4,096-byte sealed letters between them; it never learns any computer and cannot let a device in.

## Keys on each phone

- **`linkKey`**: 32-byte Ed25519 public key (64 lowercase hex chars), derived from the phone's keychain iroh key (`vibest.key`, CryptoKit `Curve25519.Signing.PrivateKey(rawRepresentation:)`). Computers know the phone by this key.
- **`phoneId`**: `SHA-256(raw 32-byte linkKey)`, 64 lowercase hex chars. Passed as `ASAuthorizationAppleIDRequest.nonce` at sign-in and stored as `phone.id`.
- **`sealKey`**: 32-byte X25519 public key (standard Base64 with padding, 44 chars ending with `=`), shared with [push notifications](push-notifications.md).

## Request signature

Every phone call to `account.vibest.dev` carries no session token and no cookie. Instead it sends one header:

```
Authorization: Ed25519 <phoneId>.<timestamp>.<signature>
```

- `<phoneId>` — 64 lowercase hex chars
- `<timestamp>` — decimal Unix seconds (accepted within ±300 s of server time)
- `<signature>` — Base64url without padding (86 chars) of the 64-byte Ed25519 signature over UTF-8:

```
vibest-account-v1\n<METHOD>\n<PATH>\n<TIMESTAMP>\n<BODY_SHA256_HEX>
```

`<METHOD>` is uppercase (`GET`, `POST`, `PATCH`, `DELETE`), `<PATH>` is the URL pathname (e.g. `/phones`), and `<BODY_SHA256_HEX>` is the 64-char lowercase hex SHA-256 of the raw request body bytes (for an empty body, `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).

On `POST /signin` the server verifies the signature against `linkKey` in the body and checks `Apple identityToken.nonce == phoneId`. On every later call it looks up `phone.link_key` by `phoneId`.

## Routes

| Route                       | Auth                              | Request                                                                                                                | Response                                                                                                                       |
| --------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `POST /signin`              | Phone sig + Apple `identityToken` | `{ identityToken, linkKey, sealKey, pushToken?, news? }` (`email` is read from `identityToken` only when `news: true`) | `200 { personId, phoneId, news }`                                                                                              |
| `GET /phones`               | Phone sig                         | empty                                                                                                                  | `200 { phones: [{ id, linkKey, sealKey, canRing, seenOn }], letters: [{ id, sealed }] }` — deletes returned letters atomically |
| `POST /phones/:id/letters`  | Phone sig                         | raw 4,096-byte `application/octet-stream` for another phone of the same person                                         | `201 { id }` — if recipient has `push_token`, rings it via `push.vibest.dev/apns`                                              |
| `PATCH /phone`              | Phone sig                         | `{ pushToken?: string \| null, news?: false }`                                                                         | `200 { seenOn, canRing }` (`seenOn` advances at most once every 7 days)                                                        |
| `DELETE /phones/:id`        | Phone sig                         | empty                                                                                                                  | `204` (removes phone and its letters)                                                                                          |
| `DELETE /account`           | Phone sig                         | `{ authorizationCode }` (fresh Apple code; server exchanges and revokes it at Apple first)                             | `204` (deletes person, phones, and letters)                                                                                    |
| `POST /apple/notifications` | Apple JWS                         | `{ payload }` (`consent-revoked` / `account-delete` deletes person; `email-disabled` clears email and `news_on`)       | `200`                                                                                                                          |
| `GET` / `POST /unsubscribe` | HMAC `token`                      | `?token=<personId>.<base64url(HMAC-SHA256)>` (or form body on `POST`)                                                  | `200` plain text (clears email and `news_on`)                                                                                  |

When `POST /phones/:id/letters` rings a recipient, the account service seals `{"title":"Vibest","body":"A new device wants your computers","environmentId":"","screen":"devices"}` under `vibest.push.v1` using the recipient's `sealKey` and posts `{ token, sealed }` to the push relay. If the relay answers `410`, the server clears `push_token`.

A nightly run (`0 3 * * *` UTC) deletes phones with `seen_on <= today - 30 days` (cascading their letters) and persons with no phones and no news.

## Letter format

Every letter is **always 4,096 bytes** (encoded as 5,464-character standard Base64 in `GET /phones`). Letters reuse the same RFC 9180 HPKE suite as [push notifications](push-notifications.md):

- **Suite:** `DHKEM(X25519, HKDF-SHA256)` (`0x0020`), `HKDF-SHA256` (`0x0001`), `AES-256-GCM` (`0x0002`) — CryptoKit `HPKE.Ciphersuite(kem: .Curve25519_HKDF_SHA256, kdf: .HKDF_SHA256, aead: .AES_GCM_256)`
- **`info`:** UTF-8 bytes of `"vibest.letter.v1"`
- **`aad`:** byte `0` alone (`Data([mode])`), binding the mode so a base-mode letter cannot be replayed as authenticated
- **Plaintext:** UTF-8 JSON right-padded with ASCII space (`0x20`) to **4,047 bytes**

Wire layout (4,096 bytes):

1. Byte `0` — mode tag: `0x01` (HPKE Base mode, `0x00`, pairing messages only) or `0x02` (HPKE Auth mode, `0x02`, trusted-peer messages only)
2. Bytes `1..33` — `enc` (32-byte ephemeral X25519 public key)
3. Bytes `33..4096` — `ciphertext` (4,047-byte ciphertext + 16-byte AES-256-GCM tag = 4,063 bytes)

For `0x02` letters, the sender uses CryptoKit `HPKE.Sender(recipientKey: peerSealKey, ciphersuite:, info:, authenticatedBy: ownSealPrivateKey)`. The recipient tries `HPKE.Recipient(privateKey: ownSealPrivateKey, ciphersuite:, info:, encapsulatedKey: enc, authenticating: trustedPeer.sealKey)` against each locally saved trusted peer (never against untrusted keys from `GET /phones`). Any letter that fails authentication or arrives in `0x01` after pairing is ignored.

## Letting a new phone in

The new device N and an existing device E verify each other's keys through a commit-reveal six-digit check over `0x01` letters before trusting each other. All key and nonce inputs to SHA-256 below are raw 32-byte values; `pairId` is 16 random bytes (32 lowercase hex chars).

```
commit(linkKey, sealKey, nonce) = hex(SHA-256("vibest.pair.commit.v1\0" || linkKey || sealKey || nonce))

H    = SHA-256("vibest.pair.code.v1\0" || linkKey_N || sealKey_N || nonce_N || linkKey_E || sealKey_E || nonce_E)
code = uint32_be(H[0..4]) % 1_000_000   (six zero-padded digits, shown as "481 207")
```

1. **N -> E (`0x01`, `pair.commit`):** After signing in and reading `GET /phones`, N picks a fresh 32-byte `nonce_N` and `pairId` per existing phone and sends:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_N>", "commit": "<commit_N>" }
   ```
   The server rings E. Neither device has revealed its nonce.
2. **E -> N (`0x01`, `pair.commit`):** When the person opens Vibest on E, E picks a fresh 32-byte `nonce_E`, stores `(pairId, phoneId_N, commit_N, nonce_E)`, and replies using N's `sealKey` from `GET /phones`:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_E>", "commit": "<commit_E>" }
   ```
   Both sides are now committed before either reveals its random number, limiting a server in the middle to one guess in a million.
3. **N -> E (`0x01`, `pair.reveal`):** Only after receiving `pair.commit` for `pairId`, N reveals its keys and nonce:
   ```json
   {
     "type": "pair.reveal",
     "pairId": "...",
     "from": "<phoneId_N>",
     "linkKey": "<64 hex>",
     "sealKey": "<44 base64>",
     "nonce": "<64 hex>"
   }
   ```
4. **E -> N (`0x01`, `pair.reveal`):** E verifies `SHA-256(linkKey_N) == phoneId_N` and `commit(linkKey_N, sealKey_N, nonce_N) == commit_N` (aborting on mismatch), then sends its own `pair.reveal` with `linkKey_E`, `sealKey_E`, and `nonce_E`. N verifies `phoneId_E` and `commit_E` the same way.
5. **Confirm:** Both devices compute `code` and show it. Only when the person taps _Allow_ on E and _Same number_ on N does each store the other's `(phoneId, linkKey, sealKey)` as a locally trusted peer.
6. **E -> N (`0x02`, `computers`):** After _Allow_, E calls `device.add` (`POST /api/device` with `{ publicKey: linkKey_N, name }`) on each reachable computer and sends one or more authenticated `0x02` letters:
   ```json
   {
     "type": "computers",
     "computers": [{ "environmentId": "...", "name": "studio", "publicKey": "<64 hex>", "relays": ["https://..."] }]
   }
   ```
   N opens the letter only under its locally trusted `sealKey_E` and connects to each computer over iroh. Any computer that was offline is added via `device.add` when E next reaches it and sent in a later `0x02` `computers` letter.
7. **Later computers:** Whenever a phone scans a new computer, it calls `device.add` for each locally trusted peer still present in `GET /phones` and sends each a `0x02` `computers` letter.
