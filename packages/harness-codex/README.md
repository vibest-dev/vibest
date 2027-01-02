# @vibest/harness-codex: the vibest Codex hooks

Vibest integrates with Codex (`codex`) through hooks given in the arguments of each start. Every hook runs
`hooks/vibest.sh <action>`, which pipes its payload to `"$VIBEST_CLI_PATH" harness hook <route>`:

- **the tool guard**: `PreToolUse` posts to `POST /api/hook/codex/guard`. It blocks when it fails, and answers deny
  itself, naming why, when vibestd cannot be reached.
- **readiness**: `SessionStart` records the Codex session id and posts `POST /api/hook/codex/ready`.
- **a typed prompt**: `UserPromptSubmit` posts to `POST /api/hook/codex/prompt`.
- **the execution end**: `Stop`, `Interrupt` and a failed `PostModelRequest` post to
  `POST /api/hook/codex/execution-end` in the background, as Codex writes the turn's end only after its hook returned.
  vibestd ends the execution once the conversation file holds that turn's `task_complete` or `turn_aborted` line.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks do nothing. The plugin ships in `@vibest/cli` under
`harnesses/codex`; the [definition](../plugin-harnesses/src/codex.ts) says how Codex is started.

## Use

`--no-daemon` keeps the hooks in the agent's terminal. `--dangerously-bypass-approvals-and-sandbox` runs without asking,
`--dangerously-bypass-hook-trust` runs these hooks, and any the person configured, without asking to trust them, and the
session's folder is trusted for this start only. Nothing is written into Codex's home.

## Limits (codex 0.180.0)

- No Codex folder of skills can be given to one start, so an agent reads vibest's skills with `vibest skill get <name>`.
- Without approvals Codex asks for no permission. A question it asks in plan mode is answered only in its terminal: no
  request hook is posted.
- Codex's subagents are left out.
