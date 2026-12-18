# @vibest/harness-grok: the vibest Grok Build plugin

vibest's integration for [Grok Build](https://x.ai) (`grok`):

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
  unsent: the runtime may submit it with the message. Those clear keys follow a tracked open execution (`Typed.prompt` or `openFirst`) after an observed stop (the terminal left working and blocked, or that execution completed, failed, or was interrupted, within the stop wait). `session.interrupt`, stop, and archive call that interrupt, and that can erase a draft typed while that execution ran. An unobserved stop sends no keys.
- **steers mid-turn**: vibest starts grok with `GROK_FOLLOW_UP_BEHAVIOR=steer`, and the `grok` definition sets
  `typedSteer`. A `vibest send --steer` while grok works is typed with a plain Enter, interrupting nothing: grok hands
  it to the model at its next tool or model step as a separate user message, and the model answers it in the same turn.
  No `UserPromptSubmit` fires for it; the turn ends with one `Stop` whose last message holds the reply. vibestd marks
  the steer delivered into the open execution once the typing succeeds. `Ctrl+Enter`, `Ctrl+I` and a second Enter on
  an empty box cancel the turn, so vibest never sends them.

Every hook pipes its payload to `"$VIBEST_CLI_PATH" harness hook <route>`, which posts it to `vibest.sock` with the
session headers (no `curl`). Every hook prints nothing and exits 0 except the guard: grok reads a `Stop` or `UserPromptSubmit` hook that prints
a decision or exits 2 as a block. A report that does not reach vibestd appends the error to `$VIBEST_HOME/vibestd.log`.
Outside a vibest agent (no `VIBEST_SESSION_ID` in the environment) the hooks do nothing.

## Use

Nothing to install. The plugin ships inside `@vibest/cli` (`harnesses/grok`, written by its build from
`src/plugin.ts`), and vibest starts each grok session with `grok --no-leader --trust --rules <system prompt> --plugin-dir <that directory>`:
loaded for that process only and trusted by grok, beside your own hooks and plugins. `--rules` appends vibest's system
prompt to grok's own on every start, so the first prompt carries only the task and an empty start sends nothing. `--no-leader` keeps the session
out of grok's background service, which would ignore `--plugin-dir`. `--trust` lets grok run the hooks in a new
worktree without asking; grok records that trust in `~/.grok/trusted_folders.toml`. vibest registers nothing in
`~/.grok`: its `config.toml`, `hooks` and `installed-plugins` stay as they were; what changes there is grok's own (that
trust and its session state).

## Limits (grok 2.0.21)

- grok loads only a `--plugin-dir` folder's hooks (not skills, commands, agents or MCP servers), so the plugin ships no
  skills; a grok agent reads vibest's skills with `vibest skill get <name>`.
- grok refuses `--add-dir` (a session works only in its cwd), so no folder besides the worktree is added.
- A turn grok ends without a report (a `!` shell command, a builtin slash command, a rewind) is settled by vibestd's
  confirmation timeout.
