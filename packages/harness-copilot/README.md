# @vibest/harness-copilot: the vibest GitHub Copilot CLI plugin

Vibest loads this plugin for one start (`copilot --plugin-dir`); nothing is written to `~/.copilot`.

- **the tool guard**: `preToolUse` posts to `POST /api/hook/copilot/guard` and prints vibestd's answer. It answers deny
  itself when vibestd cannot be reached. Copilot lets the tool run when the hook times out (30 s).
- **readiness**: `sessionStart` posts `/api/hook/copilot/ready`. Copilot runs it with the first prompt, not at startup.
- **a typed prompt**: `userPromptSubmitted` posts `/api/hook/copilot/prompt`.
- **a finished turn**: `agentStop` posts `/api/hook/copilot/execution-end`; the reply is the last `assistant.message`
  of the session's `events.jsonl`.
- **a stopped or failed turn**: Copilot runs no hook for it. `userPromptSubmitted` starts one watcher which follows
  `events.jsonl` until an `abort`, a `session.error` or the turn's `agentStop`, and posts the first two.
  `errorOccurred` runs for each retry; it only keeps the last error, which holds a usage limit's `resets_at`.
- **a question**: `ask_user` posts `/api/hook/copilot/request`.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks do nothing.
