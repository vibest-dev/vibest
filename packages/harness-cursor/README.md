# @vibest/harness-cursor: the vibest Cursor CLI plugin

vibest's integration for [Cursor's CLI](https://cursor.com/cli) (`cursor-agent`):

- **the tool guard**: before each tool call of a vibest agent, `hooks/vibest.sh guard` posts to `POST /api/hook/cursor/guard`
  on `$VIBEST_HOME/vibest.sock`, which runs the guard rules and answers in Cursor's shape (the `cursor` definition's
  `guardAnswer`); `vibest.guard` refuses `VIBEST_SESSION_ID` tampering and direct `vibest.sock` requests, and user `session.tool.execute.before` plugins may refuse other tool calls. It runs
  fail-closed.
- **readiness**: `sessionStart` posts both to `POST /api/hook/cursor/prompt`, which records the session's
  conversation id, and to `POST /api/hook/ready` (Cursor runs the two at once). A starting Cursor
  takes its first message in its launch argv (after `--`), so no start waits for a ready report; a message to a running
  Cursor is typed once the runtime shows it settled (herdr), or at once (herdr-core, which shows no state for Cursor).
- **an execution at work**: `afterAgentThought`, `postToolUse` and `beforeSubmitPrompt` post to
  `POST /api/hook/cursor/prompt`; vibestd shows the session working, and opens an execution for a prompt the
  user typed. Cursor runs a plugin's `beforeSubmitPrompt` only when user or project hooks also have one.
- **the execution end**: `afterAgentResponse` posts to `POST /api/hook/cursor/execution-end`; vibestd writes the session's
  result and shows it idle. Cursor does not run a plugin's `stop` hook.

- **typed messages**: Cursor cannot take messages through its hooks, so vibestd types them without clearing the input
  box first. After `vibest interrupt` of an execution vibest typed, it sends `ctrl+u` to remove the prompt Cursor drew
  back.

## Limits (cursor-agent 2026.11.13)

- Results come only from `afterAgentResponse`. An execution Cursor ends without a response (an error, Ctrl+C) sends
  nothing: on herdr vibestd records it `lost` once the pane is idle for 10 s; on herdr-core it stays open until the next
  response or `vibest interrupt`.
- A prompt you type in the pane is seen from its first thought or tool call, not when you submit it, and its text is not
  recorded.
- No permission, question or login wait is reported, so a Cursor session is never shown blocked on herdr-core. Sessions
  start with `--force`, so Cursor's own approval dialog does not hold them; vibest's guard still refuses what vibest
  forbids.
- A draft you leave in a vibest session's input box is not erased, but a message vibest types there is added to it and
  submitted with it: on herdr-core once the core stops holding the message (it holds it while you type), on herdr at
  once.
- On herdr-core, after you stop your own prompt with Ctrl+C before Cursor answers, its execution stays open, so a
  queued message waits until the next response or `vibest interrupt`.

A report that does not reach vibestd fails its hook (never blocking the execution) and appends the error to
`$VIBEST_HOME/vibestd.log`. Nothing is written to the terminal.

Outside a vibest agent (no `VIBEST_SESSION_ID` in the environment) the hooks do nothing.

## Use

Nothing to install. The plugin ships inside `@vibest/cli` (`harnesses/cursor`, written by its build from
`src/plugin.ts`), and vibest starts each Cursor session with `cursor-agent --plugin-dir <that directory>`: loaded for that
session only, beside your own hooks and plugins. Your `~/.cursor` is not changed.

The hooks post to `$VIBEST_HOME/vibest.sock` through `"$VIBEST_CLI" harness hook`, the vibest that started the session; no `curl` is needed.
