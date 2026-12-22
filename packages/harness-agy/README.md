# @vibest/harness-agy: the vibest Antigravity CLI plugin

vibest's integration for the [Antigravity CLI](https://antigravity.google/docs/cli) (`agy`): a plugin that agy loads from
`~/.vibest/harnesses/agy` (a versionless link vibestd keeps pointing at the install's `harnesses/agy`),
registered once in `~/.gemini/config/plugins.json` by `vibest harness setup agy`.
`vibest/` holds `plugin.json`, `hooks.json`, `hook.sh` and the builtin skills.

- **the conversation and the execution start**: `SessionStart` (after the first input) and `PreInvocation` (before each
  model call; vibestd reads only the first of a turn, `invocationNum` 0) post to `POST /api/hook/agy/prompt` on `$VIBEST_HOME/vibest.sock`; vibestd records the conversation id it resumes with
  `agy --conversation` and shows the session working.
- **the execution end**: `Stop` posts to `POST /api/hook/agy/execution-end`; the execution completes, or fails with
  agy's `error`. The reply is the transcript step that `Stop` names (`transcriptPath`), read by vibestd on the machine
  where agy ran. It is empty when the file is missing or not in the shape vibest knows (an agy format change shows as no
  reply), and `vibest read` still shows the terminal.
- **the tool guard**: `PreToolUse` posts to `POST /api/hook/agy/guard`; vibestd answers in agy's shape and
  a refused call does not run. When the post fails, `hook.sh` answers `deny` itself, with the reason (`vibestd unreachable`, an HTTP status, or why `$VIBEST_CLI_PATH` could not run).
- **the first message**: a process vibest starts (a new session, or a resume after its terminal is gone) gets its first
  message as `agy --prompt-interactive <message>`, so agy takes it once it is ready itself: herdr-core has no state for
  agy that could say so. While it waits, vibest's startup step accepts agy's folder trust dialog.
- **typed messages**: later messages are typed into agy without clearing the input box first. That does not keep a
  draft you left there unsent: the runtime may submit it with the message (herdr-core after its own hold, herdr and
  Rex at once). The clear keys (`ctrl+e`, then `ctrl+u` 40 times) follow a tracked open execution (`Typed.prompt`, or `openFirst` for this argv prompt) after an observed stop (that execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status is not read). `session.interrupt`, a steered send, stop, and archive call that interrupt, and that can erase a draft typed while that execution ran. An unobserved stop sends no keys.
- **agy's own subagents** run their own conversations in the same process and fire the same hooks; only the first
  conversation the process reports goes to vibestd.

vibest writes nothing to the terminal for agy. Its launch passes `--settings {"allowNonWorkspaceAccess":true}`, for
this session only, so agy reaches the project folder and scratchpad without adding them to its workspace. vibest reads
`~/.gemini/config/plugins.json` to see whether the plugin is registered and changes it only through `vibest harness setup`;
agy's other settings and credentials are not read or changed.

## Limits (agy 1.5.9)

- Esc fires no hook: an execution the person stops with Esc stays open, and queued messages wait for it, until the
  person's next prompt or the process exit. agy's definition says every prompt starts a new turn (`promptStartsTurn`), so
  that next prompt ends the open execution interrupted, with no reply, and opens a new one; a later `Stop` ends only the
  newest execution. `vibest interrupt` presses Esc too, so it reports the interrupt as not confirmed and leaves the
  execution open.
- The guard is fail-open where agy is: a hook agy cannot start, or one past its 30 s timeout, is skipped and the tool
  runs, with nothing else asking first (`--dangerously-skip-permissions`).
- Each new folder a session runs in (every worktree) is added to the profile's `trustedWorkspaces` by agy itself when
  vibest accepts its trust dialog; the list grows by one entry per session, and vibest never reads or cleans it.
- On herdr-core nothing shows agy blocked (sign-in, a plan waiting for approval).
- Usage: vibest has no agy usage data (it never runs agy's print mode, which opens a browser sign-in when agy is
  signed out); a session that hits a model's limit ends at its `Stop` with agy's error.

Outside a vibest agent (no `VIBEST_SESSION_ID`) the hooks report nothing.

## Use

Run `vibest harness setup agy` (or choose agy on the first run) once: it shows the entry it adds to
`~/.gemini/config/plugins.json` and writes it only when you answer yes or press Enter. Until then `vibest harness ls` shows agy
unavailable. The plugin ships inside `@vibest/cli` (`harnesses/agy`, written by its build from `src/plugin.ts`), and
the registered path does not change across updates. Outside a vibest session (no `VIBEST_SESSION_ID`) its hooks report
nothing and allow every tool call; vibest's skills are still listed in every agy session.
To start agy through a wrapper such as agyx, add a plugin of your own that sets the definition's `binary` to the wrapper;
vibest does not assume the binary is named `agy`.
