# @vibest/harness-kimi: the vibest Kimi Code hooks

Kimi Code (`kimi`) takes no hooks for a single start, so `vibest harness setup kimi` asks to add one entry to
`~/.kimi-code/plugins/installed.json` and writes it only when you answer `y` or `yes`. It names this plugin's folder, whose
`kimi.plugin.json` runs `hook.sh <action>`, which pipes its payload to `"$VIBEST_CLI_PATH" harness hook <route>`:

- **the tool guard**: `PreToolUse` posts to `POST /api/hook/kimi/guard`. When vibestd cannot be reached it exits 2,
  the only exit code with which Kimi Code refuses a call.
- **readiness**: `SessionStart` records the session id and posts `POST /api/hook/kimi/ready`.
- **a typed prompt**: `TurnStarted` (not `UserPromptSubmit`, which also fires when a prompt is only queued) posts to `POST /api/hook/kimi/prompt`.
- **the execution end**: `Stop`, `StopFailure` and `Interrupt` post to `POST /api/hook/kimi/execution-end`.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks do nothing. The plugin ships in `@vibest/cli` under
`harnesses/kimi`; the [definition](../plugin-harnesses/src/kimi.ts) says how Kimi Code is started.

## Limits (kimi 2.12.0)

- No Kimi Code folder of skills is given to a start, so an agent reads vibest's skills with `vibest skill get <name>`.
- A hook that times out, or whose script is gone, lets the tool run.
- The person's own `!` commands pass through the tool guard too.
