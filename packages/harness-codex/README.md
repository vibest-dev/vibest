# @vibest/harness-codex: vibest's Codex hooks

vibest's integration for [Codex](https://github.com/openai/codex) (`codex`), built on Codex's own hooks:

- **the tool guard**: `PreToolUse` runs `hooks/vibest.sh guard`, which posts to `POST /api/hook/codex/guard` on
  `$VIBEST_HOME/vibest.sock`; vibestd maps Codex's tool call to the guard's shape (the `codex` definition's `guardCall`)
  and answers `{}` or a `PreToolUse` `permissionDecision: "deny"` with the reason. The hook answers deny itself, naming
  why, when vibestd cannot be reached or answers an error, and is registered with `onFailure = "block"`.
- **the harness session id and readiness**: `SessionStart` posts its `session_id` and `POST /api/hook/codex/ready`.
- **a typed prompt**: `UserPromptSubmit` posts to `POST /api/hook/codex/prompt`.
- **the execution end**: `Stop` (the last reply) posts to `POST /api/hook/codex/execution-end`. No hook reports an interrupt: Codex runs `Interrupt` before its interface leaves the turn, so text typed at that hook would land in the dying turn; `vibest interrupt` is confirmed when the runtime reports the pane no longer working.
- **subagents are left out**: a Codex subagent's hooks carry `agent_id`; vibestd ignores its prompts and ends, and a
  subagent's turn end is `SubagentStop`, which is not registered.

Every hook pipes its payload to `"$VIBEST_CLI_PATH" harness hook <route>` and exits 0. Outside a vibest agent (no
`VIBEST_SESSION_ID` in the environment) the hooks do nothing.

## Use

Nothing to install. The script ships inside `@vibest/cli` (`harnesses/codex`, written by its build from
`src/plugin.ts`). vibest registers it for one launch only, in the argv: `codex --no-daemon
--dangerously-bypass-hook-trust -c hooks.<Event>=[…]`. Codex's own config and its trusted-hook state are not changed,
and `--no-daemon` keeps the session in its pane, so the hooks see the pane's `VIBEST_*` environment.

## Limits (codex 0.175)

- A turn that ends on a model API error runs no Codex hook: Codex runs `PostModelRequest` (`status: failed`) per
  attempt, but nothing marks the last attempt, and no `Stop` follows. vibestd closes such an execution `lost` once the
  runtime reports the pane idle and no end hook came; Codex's error text is not in it, so a usage limit is not
  recognised.
- Codex takes no message through its hooks, so vibestd types messages into its input box.
