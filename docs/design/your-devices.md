# Your Devices

Wire protocol for optional Sign in with Apple and letting a person's phones and tablets share their computers through `apps/account` (`account.vibest.dev`). The server only stores which phones belong to one person and carries 4,096-byte sealed letters between them; it never seals anything, never learns any computer, and cannot let a device in.

## Keys on each phone

- **`linkKey`**: 32-byte Ed25519 public key (64 lowercase hex digits), derived from the phone's keychain iroh key (`vibest.key`, CryptoKit `Curve25519.Signing.PrivateKey(rawRepresentation:)`). Computers know the phone by this key.
- **`phoneId`**: `SHA-256(raw 32-byte linkKey)` in lowercase hex (64 digits). Passed as `ASAuthorizationAppleIDRequest.nonce` at sign-in and stored as `phone.id`.
- **`sealKey`**: 32-byte X25519 public key (44-character standard Base64 ending with `=`), shared with [push notifications](push-notifications.md).

What a phone knows about the others (the devices it trusts, the names of computers, a comparison in progress, letters not yet sent or opened) stays with the link key in the keychain, readable on this device only (`ThisDeviceOnly`): a backup restored on another phone does not bring it.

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

| Route                       | Auth                              | Request                                                                                                                                            | Response                                                                                                                                                                                                                                                              |
| --------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /signin`              | Phone sig + Apple `identityToken` | `{ identityToken, linkKey, sealKey, pushToken?, news? }` (`email` is read from `identityToken` only when `news: true`)                             | `200 { personId, phoneId, news }`                                                                                                                                                                                                                                     |
| `GET /phones`               | Phone sig                         | empty                                                                                                                                              | `200 { phones: [{ id, linkKey, sealKey, canRing, seenOn }], letters: [{ id, sealed }] }` — `phones` includes the asking phone, ordered by `id`; `letters` have whole-number `id` in ascending order and are deleted atomically; reading alone does not renew `seenOn` |
| `POST /phones/:id/letters`  | Phone sig                         | `{ sealed, ring? }` (`sealed`: 5,464-char standard Base64 of the 4,096-byte letter; `ring`: optional 2,796-char standard Base64 push notification) | `201 { id }` (`id` is a whole number) — without `ring` nothing rings; with `ring` and a stored `push_token`, forwards `{ token, sealed: ring }` to `push.vibest.dev/apns` and clears `push_token` on `410`                                                            |
| `PATCH /phone`              | Phone sig                         | `{ pushToken?: string \| null, news?: false }` (body `{}` only renews `seenOn`)                                                                    | `200 { seenOn, canRing }` (`seenOn` advances at most once every 7 days)                                                                                                                                                                                               |
| `DELETE /phones/:id`        | Phone sig                         | empty                                                                                                                                              | `204` (removes phone and its letters)                                                                                                                                                                                                                                 |
| `DELETE /account`           | Phone sig                         | `{ authorizationCode }` (fresh Apple code; server exchanges it, checks `id_token.sub` matches this person, and revokes at Apple first)             | `204` (deletes person, phones, and letters)                                                                                                                                                                                                                           |
| `POST /apple/notifications` | Apple JWS                         | `{ payload }` (`consent-revoked` and `account-deleted` delete person; `email-disabled` clears `email` and `news_on`)                               | `200`                                                                                                                                                                                                                                                                 |
| `GET` / `POST /unsubscribe` | HMAC `token`                      | `?token=<personId>.<base64url(HMAC-SHA256)>` (or form body on `POST`)                                                                              | `200` `text/plain; charset=utf-8` `"News switched off."` (`400` `"Invalid link."`)                                                                                                                                                                                    |

- **`pushToken`**: APNs device token as hex, 32 to 128 bytes (64 to 256 hex digits; stored lowercase). Passing `null` clears it; leaving `pushToken` out keeps the stored value on repeat `POST /signin` and `PATCH /phone`. The app sends a new token as soon as iOS gives it, also while no computer is connected.
- **`seenOn`**: UTC calendar date formatted `YYYY-MM-DD`. Opening the app sends `PATCH /phone` (`{}` when neither `pushToken` nor `news` changes) so `seenOn` renews once 7 days have passed; `GET /phones` alone never renews `seenOn`.
- **Nightly cleanup** (`0 3 * * *` UTC): deletes phones with `seen_on <= today - 30 days` (cascading their letters) and persons with no phones and no news.

## Ringing a phone

Only the new device's first `pair.commit` request includes `ring`; replies and later `computers` letters omit `ring` and never ring. The sending phone seals `ring` itself with the target phone's `sealKey` from `GET /phones`:

- **Suite and context:** same RFC 9180 HPKE ciphersuite as letters (`DHKEM(X25519, HKDF-SHA256)`, `HKDF-SHA256`, `AES-256-GCM`), a fresh Base-mode (`0x00`) context without sender authentication
- **`info`:** UTF-8 bytes of `"vibest.push.v1"`
- **`aad`:** empty (no additional authenticated data)
- **Plaintext:** UTF-8 JSON right-padded with ASCII spaces (`0x20`) to exactly `2,048` bytes
- **Wire encoding:** `32 + 2,048 + 16 = 2,096` bytes (`[0, 32)` `enc`, `[32, 2096)` ciphertext + tag), with no mode byte in front, encoded as ordinary standard Base64 with padding (`2,796` characters ending with `=`)

The notification that opens _Your devices_ is its own payload with no computer (`environmentId`, `projectId`) and no `attentionId` or `sessionId`:

```json
{ "title": "Vibest", "body": "A new device wants your computers", "screen": "devices" }
```

Today's computer notification payload is defined in `packages/core/src/push/seal.ts`. The mobile app step teaches the iOS Notification Service Extension (`apps/vibest-mobile/modules/vibest-push/ios`, `PushSealing.swift`) and the app's notification router this second form so tapping opens _Your devices_.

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
code = uint32_be(H[0, 4)) % 1_000_000   (six zero-padded decimal digits, shown as "707 857")
```

Each phone's display `name` comes from the phone itself (the same `Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone")` sliced to 80 characters used by QR pairing in `apps/vibest-mobile/src/connect.tsx`), carried inside encrypted letters so the server never sees it.

1. **N -> E (`0x01`, `pair.commit`, with `ring`):** After signing in and reading `GET /phones`, N picks a fresh 32-byte `nonce_N` and 16-byte `pairId` per existing phone and sends:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_N>", "commit": "<commit_N>" }
   ```
   When `canRing` is true, N attaches `ring` sealed for E's `sealKey`. Neither device has revealed its nonce.
2. **E -> N (`0x01`, `pair.commit`):** When the person opens Vibest on E, E picks a fresh 32-byte `nonce_E`, keeps `(pairId, phoneId_N, commit_N, nonce_E)`, and replies using N's `sealKey` from `GET /phones`:
   ```json
   { "type": "pair.commit", "pairId": "...", "from": "<phoneId_E>", "commit": "<commit_E>" }
   ```
   Both sides are now committed before either reveals its nonce, so neither side, nor a server between them, can choose its keys or nonce to fit those of the other.
3. **N -> E (`0x01`, `pair.reveal`):** Only after receiving `pair.commit` for `pairId`, N sends its keys, nonce, and own `name`:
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
4. **E -> N (`0x01`, `pair.reveal`):** E checks `SHA-256(linkKey_N) == phoneId_N` and `commit(linkKey_N, sealKey_N, nonce_N) == commit_N` (aborting on mismatch), then sends its own `pair.reveal` with `linkKey_E`, `sealKey_E`, and `nonce_E`. N checks `phoneId_E` and `commit_E` the same way.
5. **Confirm:** Both devices show `code` (`707 857` in the fixture). Each side trusts the other on its own press (_Allow_ on a phone that has computers, _Same number_ on one that has none, whichever of the two signed in first) and saves `(phoneId, linkKey, sealKey)` locally; no message confirms it back. **Each press lets the other device in on the computers of the phone it is made on, at once,** and on those added there later; the card says so. The digits compare what both devices hold of this exchange: the `linkKey`, `sealKey` and nonce of each. A security review of this pairing comes before _Your devices_ is switched on. Because `GET /phones` deletes letters on fetch, if E's `0x02` `computers` letter reaches N before _Same number_ is tapped, N keeps unopened `0x02` letters locally until _Same number_ saves E's trusted `sealKey` and then opens them. Once a `pairId` is finished or cancelled, ignore further letters for that `pairId` without blocking a later device starting a new `pairId`.
6. **E -> N (`0x02`, `computers`):** After _Allow_, E calls `device.add` (`POST /api/device` with `{ publicKey: linkKey_N, name }`) on each reachable computer and records `(N, computer) -> deviceId`. E sends one or more `0x02` letters carrying E's own `name` (each side keeps the other's name from N's `pair.reveal` and E's first `0x02` letter), each computer's `deviceId` (N's id returned by `device.add`), `senderDeviceId` (E's own `deviceId` on that computer), and `relays` with the home relay first:
   ```json
   {
     "type": "computers",
     "name": "iPhone",
     "computers": [
       {
         "environmentId": "11111111-1111-4111-8111-111111111111",
         "deviceId": "22222222-2222-4222-8222-222222222222",
         "senderDeviceId": "33333333-3333-4333-8333-333333333333",
         "name": "studio",
         "publicKey": "<64 hex>",
         "relays": ["https://home.relay.example/", "https://other.relay.example/"]
       }
     ],
     "pending": ["MacBook Pro"],
     "tooOld": ["old-box"]
   }
   ```
   `pending` and `tooOld` are optional lists of computer names, so that both devices can say what is still missing: computers E could not reach, and computers whose Vibest has no `device.add`. A list replaces the one of the letter before; a letter without it changes nothing. When E has several letters to send, the first one carries them.
   N stores its own `deviceId` for each computer (for _Forget_), keeps `(E, computer) -> senderDeviceId`, and connects over iroh. Offline computers are added via `device.add` when E next reaches them and sent in a later `0x02` `computers` letter; a computer that turns out too old then is reported the same way. A letter that could not be sent (no answer, or `5xx`) is kept and sent when the service answers again; its computers are let in already and do not count as offline.
   After _Same number_, N does the same for E with the computers it already has. So it does not matter which of two devices signed in first: the one with the computers brings them over. A device without computers sends the letter with an empty list, which tells the other that nothing is on its way.
7. **Later computers and removal:** Whenever a phone scans a new computer, it notes it as pending for each trusted peer, and as soon as it is connected calls `device.add` for each locally trusted peer still in `GET /phones`, records `(peer, computer) -> deviceId`, and sends each a `0x02` `computers` letter (without `ring`); the receiver records `(sender, computer) -> senderDeviceId` the same way. When the person taps _Remove_ on another phone in _Your devices_, the phone calls `device.remove` with its stored `(other phone, computer) -> deviceId`, then calls `DELETE /phones/:id`. It can do so only for the computers it has such a pair for, and names those it removed the device from and those that did not answer. Access on any other computer goes on until the device is removed there, in Settings or with `vibest device remove`; when the phone has no pair at all, the device was signed out of the account and nothing more, and the page says that. `DELETE /account` takes no access away either.

### Asking, and asking again

A phone asks the others (step 1) after its own sign-in, and later only when the person presses _Ask again_, never by itself after a _Not the same_, _Don't allow_ or _Cancel_. A press asks each device in `GET /phones` that is not trusted yet, or that was trusted here but has sent no computers so far. A new `pair.commit` replaces an earlier exchange with the same device that had got an answer. A step that could not be sent yet goes with its exchange when that is refused, cancelled or replaced, so the other device never gets a question nobody can finish. While a phone without computers waits (for the other to sign in, to answer, or to reach a computer that is off) it keeps that in its record and shows its waiting page again after a restart.

## Shared fixture

`packages/core/fixtures/your-devices.json` holds one worked example with fixed keys (keys, nonces, commits, six-digit code `707 857`, one `0x01` letter, one `0x02` letter, one `ring` notification, and one signed `POST /phones/:id/letters` request with `ring`). `apps/account`'s tests check the hashes, digits, lengths, and the signed request (including forwarding `ring` to the push relay and fetching the letters verbatim); opening the sealed letters and `ring`, and the digits, are checked with the same file by the Swift test of the app's native module (`apps/vibest-mobile/modules/vibest-push/test/PushSealingTest.swift`).
