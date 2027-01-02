# @vibest/harness-copilot: the vibest GitHub Copilot CLI plugin

Vibest loads this plugin for one start (`copilot --plugin-dir`) and writes nothing to `~/.copilot`; what is there,
Copilot writes itself.

- **the tool guard**: `preToolUse` posts to `POST /api/hook/copilot/guard` and prints vibestd's answer. It answers deny
  itself when vibestd cannot be reached. Copilot lets the tool run when the hook times out (30 s).
- **readiness**: `sessionStart` posts `/api/hook/copilot/ready`. Copilot runs it with the first prompt, not at startup.
- **a typed prompt**: `userPromptSubmitted` posts `/api/hook/copilot/prompt`.
- **a turn's end**: `userPromptSubmitted` starts one watcher which follows the session's `events.jsonl` and posts
  `/api/hook/copilot/execution-end`, once:
  - finished: `agentStop` only keeps its input; the watcher posts it when the hook's own line is in the file, and the
    reply is the last `assistant.message` before that line. A message queued with Ctrl+Q starts before that: its
    prompt hook posts the end first.
  - stopped or failed: Copilot runs no hook for it; the watcher sees an `abort` or a `session.error` line, or the
    prompt's own line cut out again. `errorOccurred` runs for each retry; it only keeps the last error, which holds a
    usage limit's `resets_at`.
- **a question**: `ask_user` posts `/api/hook/copilot/request`.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks do nothing.
