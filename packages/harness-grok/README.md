# @vibest/harness-grok: the vibest Grok Build plugin

Vibest integrates with Grok Build (`grok`) through these hooks:

- **the tool guard**: before each tool call of a vibest agent, `PreToolUse` runs `hooks/vibest.sh guard`, which posts
  to `POST /api/hook/grok/guard` on `$VIBEST_HOME/vibest.sock`; vibestd maps grok's tool call to the guard's shape (the
  `grok` definition's `guardCall`) and answers `{"decision":"allow"}` or `{"decision":"deny","reason":…}`. The hook
  runs fail-closed, and answers deny itself, naming why, when vibestd cannot be reached or answers an error.
- **readiness**: `SessionStart` records the session's own grok session id and posts `POST /api/hook/grok/ready`.
- **a typed prompt**: `UserPromptSubmit` posts to `POST /api/hook/grok/prompt`.
- **the execution end**: `Stop` (a real turn end), `StopFailure` and `StopCancelled` post to
  `POST /api/hook/grok/execution-end`; vibestd writes the session's result (completed, failed or interrupted).
  grok can report a cancelled turn after the next turn's `UserPromptSubmit`, so the hook records each prompt's
  `promptId` and does not post a turn end whose `promptId` started before the newest turn.
- **subagents are left out**: grok's subagents report with their own session id, which is not the one `SessionStart`
  recorded, so their prompts and turn ends are not posted; a failed or cancelled report that names `subagentType` is
  ignored by vibestd.
- **typed messages**: grok takes no messages through its hooks, so vibestd types them and does not clear the box
  first (`Ctrl+A Ctrl+K` would; `Esc Esc` would open grok's rewind picker). Not clearing first does not keep a draft
  unsent: the runtime may submit it with the message. Those clear keys follow a tracked open execution (`Typed.prompt` or `openFirst`) after an observed stop (that execution completed, failed, or was interrupted, within the stop wait). `session.interrupt`, a steered send, stop, and archive call that interrupt, and that can erase a draft typed while that execution ran. An unobserved stop sends no keys.

Every hook pipes its payload to `"$VIBEST_CLI_PATH" harness hook <route>`, which posts it to `vibest.sock` with the
session headers (no `curl`). Every hook prints nothing and exits 0 except the guard: grok reads a `Stop` or `UserPromptSubmit` hook that prints
a decision or exits 2 as a block. A report that does not reach vibestd appends the error to `$VIBEST_HOME/vibestd.log`.
Outside a vibest agent (no `VIBEST_SESSION_ID` in the environment) the hooks do nothing.

## Use

The plugin ships in `@vibest/cli` under `harnesses/grok`. The [launcher](../plugin-harnesses/src/grok.ts) passes
`--always-approve` for automatic approval and `--trust` for worktree trust. Grok records trust in
`~/.grok/trusted_folders.toml`. Vibest does not register anything in `~/.grok`.

`--no-leader` avoids Grok's background service, which ignores `--plugin-dir`. The plugin loads for this process only.
`--rules` appends Vibest's system prompt on each start; the first prompt carries only the task. An empty start sends nothing.

## Limits (grok 2.0.6)

- grok loads only a `--plugin-dir` folder's hooks (not skills, commands, agents or MCP servers), so the plugin ships no
  skills; a grok agent reads vibest's skills with `vibest skill get <name>`.
- grok refuses `--add-dir` (a session works only in its cwd), so no folder besides the worktree is added.
- After a turn that failed on its credentials grok reports `blocked` (OSC 7501) until its next turn, though its input
  box is open. vibestd gives the session the status `error` then (`failureStatus` of the definition), and types the next message with the runtime's `force`
  when the screen ends with the empty box and the line `Shift+Tab:mode │ Ctrl+.:shortcuts` (`blockedByFailure` of the
  definition; screens of 2.0.25). On another screen, such as `/login`, a list or a draft, the message waits for the next
  change of grok's state or the next message.
- A turn grok ends without a report (a `!` shell command, a builtin slash command, a rewind) is settled by vibestd's
  confirmation timeout: as completed when it was the person's `/compact` (`unreported` of the definition), else as not
  started.
