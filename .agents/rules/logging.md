# Logging

1. A log line answers a question someone reconstructing vibestd's behaviour will ask and that the event log, the read model or a command cannot answer: lifecycle, decisions with their reason, failures with their cause. No line per request and no success-path line; requests are counted (`packages/server/src/requests.ts`).
2. Never log message text, prompt text, terminal content, model output, tokens or secret values; log ids and sizes.
3. Write through `Effect.log*` with ids and the cause in structured fields. Packages do not print: `console` and Effect's `Console` are refused by oxlint outside the vibestd entry point and the shutdown deadline.

Details and levels: [docs/design/logging.md](../../docs/design/logging.md).
