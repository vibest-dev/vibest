# Vibest HTTP API contract

[openapi.json](openapi.json) is the OpenAPI 3.1 contract for clients such as the
[desktop app](../../apps/vibest-desktop/crates/api/build.rs). Vibest also serves it at `GET /openapi.json`.
Regenerate it from `VibestApi` with `pnpm --filter @vibest/protocol contract`; do not edit it by hand.

Use each operation's header parameters, `x-vibest-access` and `x-vibest-here` to determine who can call it and where.
`info.version` is the local protocol; `info.x-vibest-generation` is the generation used between environments.

- Local clients use HTTP over the Unix socket `$VIBEST_HOME/vibest.sock` (default `~/.vibest/vibest.sock`).
- Non-browser TCP clients use `Authorization: Bearer <token>` on `127.0.0.1:<port>`. The signed-in web UI uses a
  same-origin cookie. See the contract's `info.description` for the browser checks and conditional failures.

## Keeping a view current

1. Subscribe to `event.subscribe` (`GET /api/event`, Server-Sent Events). Wait for `server.connected` before reading lists.
2. For each connected environment, read its current lists using the event's `environmentId`. Buffer that source's events
   during the read, then apply them in order. Track session changes independently of project changes. Skip unknown event types.
3. The stream is live, not a replay. If it ends, including with `EventDeliveryFailed`, subscribe and read again.

An agent session receives project-scoped events only for its own project, plus local environment, harness and runtime events.
It receives no peer streams. Use the `types` query parameter to filter events. For stored facts about one session, use `experimental.session.log`.
