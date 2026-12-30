# vibest push relay

Stateless Cloudflare Worker that forwards encrypted push notifications from a Vibest computer to Apple's production
APNs service (`api.push.apple.com`) for topic `dev.vibest.mobile`. It stores nothing and keeps Workers logs off
(`observability.enabled` is `false`).

## Contract

`POST /apns` accepts JSON with exactly two fields:

```json
{ "token": "<hex APNs device token>", "sealed": "<2,796-character base64 block>" }
```

The relay attaches the fixed alert `"Vibest"` / `"An agent needs you"` with `mutable-content: 1`, signs the request
deterministically with an ES256 provider JWT quantized to 45-minute windows, sets `apns-expiration` to 24 hours from
now, and returns:

- `204` — delivered to Apple
- `410` — address is gone (Apple `410` or `400 BadDeviceToken`)
- `429` — rate limited (10/min per phone, 60/min per sender IP); try again later
- `503` — Apple or upstream error; try again
- `400` / `413` — invalid or oversized (> 4,096 bytes) request

## Deployment status

Not deployed. `wrangler.jsonc` configures no route, disables `workers_dev` and `preview_urls`, and holds no keys.
Required secrets (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`) and the custom domain route are added only when deploying
with the Apple account.
