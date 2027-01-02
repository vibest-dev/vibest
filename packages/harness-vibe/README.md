# @vibest/harness-vibe: the vibest Mistral Vibe hooks

Mistral Vibe (`vibe`) loads no hooks for a single start, so `vibest harness setup vibe` adds them at the end of its
`hooks.toml` after showing the change. Each entry runs `hooks/vibest.sh <action>`, which pipes its payload to
`"$VIBEST_CLI_PATH" harness hook <route>`:

- **the tool guard**: `pre_tool`, with `strict = true`, posts to `POST /api/hook/vibe/guard`. It answers deny itself,
  naming why, when vibestd cannot be reached.
- **readiness**: `session_start` posts `POST /api/hook/vibe/ready`.
- **a typed prompt**: `pre_agent` posts to `POST /api/hook/vibe/prompt`.
- **the execution end**: `post_agent` (the reply) and a `turn_failed` `notification` post to
  `POST /api/hook/vibe/execution-end`.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks do nothing. The plugin ships in `@vibest/cli` under
`harnesses/vibe`; the [definition](../plugin-harnesses/src/vibe.ts) says how Mistral Vibe is started, and
[H32](../../docs/features/harnesses.md) what it can do.
