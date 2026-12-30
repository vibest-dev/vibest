# vibest account service

Cloudflare Worker with a D1 database that links a person's phones and tablets and passes 4,096-byte sealed letters
between them. Workers logs stay off (`observability.enabled` is `false`), and no names, device kinds, computers,
counts, or network addresses are stored.

## Storage

One D1 migration (`migrations/0001_initial.sql`) creates three `STRICT` tables:

- `person`: `id`, `apple_id`, optional `email` and `news_on` (only when news is ticked), `created_on`
- `phone`: `id` (SHA-256 of the phone's Ed25519 key), `person_id`, `link_key`, `seal_key`, optional `push_token`,
  `seen_on` (renewed at most once a week)
- `letter`: `id`, `phone_id`, `sealed` (always 4,096 bytes, deleted when fetched)

A nightly scheduled run (`0 3 * * *`) removes phones whose `seen_on` is 30 days old or older (cascading their letters)
and persons with no remaining phone and no news subscription.

## Routes

See [docs/design/your-devices.md](../../docs/design/your-devices.md) for the exact signature, letter, and pairing
formats.

- `POST /signin` — verify Apple identity token and phone signature; create or find person, create or update phone
- `GET /phones` — list the person's phones (`id`, `linkKey`, `sealKey`, `canRing`, `seenOn`) and fetch-and-delete this
  phone's letters
- `POST /phones/:id/letters` — store an exact 4,096-byte sealed letter for another phone of the same person and, when
  the caller includes a sender-sealed `ring` block and the recipient has a push address, forward it to the push relay
- `PATCH /phone` — renew push address, `seen_on` (at most once every 7 days), or turn off news
- `DELETE /phones/:id` — remove a phone of the same person and its letters
- `DELETE /account` — exchange and revoke Apple's authorization code (matching the person's subject), then delete the
  person and all phones and letters
- `POST /apple/notifications` — verify Apple server-to-server notices (`consent-revoked`, `account-deleted`,
  `email-disabled`)
- `GET` / `POST /unsubscribe` — turn off news with a signed token from an email link

## Deployment status

Not deployed. `wrangler.jsonc` configures no route, no `database_id`, disables `workers_dev` and `preview_urls`, and
holds no keys. Before deploying:

1. Create the D1 database `vibest-account` in the EU (`--jurisdiction=eu`) in Cloudflare, add its `database_id` to
   `wrangler.jsonc`, and apply `migrations/0001_initial.sql`.
2. Create a Sign in with Apple private key in the Apple Developer account and set Worker secrets `APPLE_KEY`,
   `APPLE_KEY_ID`, `APPLE_TEAM_ID`, and a random `NEWS_SECRET`.
3. Add the custom domain route `account.vibest.dev` and DNS record in Cloudflare.
4. Register `https://account.vibest.dev/apple/notifications` as the Server-to-Server Notification Endpoint on the
   `dev.vibest.mobile` App ID.
5. Publish `vibest.dev/privacy` with the controller contact (e.g. `privacy@vibest.dev`), and register the sending
   domain with Apple's Private Email Relay service before sending any news email.
