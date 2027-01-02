# @vibest/harness-agy: the vibest Antigravity CLI plugin

The [Antigravity CLI](https://antigravity.google/docs/cli) loads the plugin from `$VIBEST_HOME/harness/plugins/agy`
(default `~/.vibest/harness/plugins/agy`). `harness/plugins` is the versionless link to the installed bundles.
`agy/vibest/` holds `plugin.json`, `hooks.json`, `hook.sh` and the built-in skills.

- **the conversation and the execution start**: `SessionStart` (after the first input) and `PreInvocation` (before each
  model call; vibestd reads only the first of a turn, `invocationNum` 0) post to `POST /api/hook/agy/prompt` on `$VIBEST_HOME/vibest.sock`; vibestd records the conversation id it resumes with
  `agy --conversation` and shows the session working.
- **the execution end**: `Stop` posts to `POST /api/hook/agy/execution-end`; the execution completes, or fails with
  agy's `error`. The reply is the transcript step that `Stop` names (`transcriptPath`), read by vibestd on the machine
  where agy ran. It is empty when the file is missing or not in the shape vibest knows (an agy format change shows as no
  reply), and `vibest read` still shows the terminal.
- **the tool guard**: `PreToolUse` posts to `POST /api/hook/agy/guard`; vibestd answers in agy's shape and
  a refused call does not run. When the post fails, `hook.sh` answers `deny` itself, with the reason (`vibestd unreachable`, an HTTP status, or why `$VIBEST_CLI_PATH` could not run).
- **first message**: agy runs no hook before its feature flags have arrived from Google. It waits 3 seconds for them (a new
  conversation twice), then sends a first message from its arguments without them, and that turn runs unseen and
  unguarded. So Vibest starts agy without the message, new or resumed, and types it once agy shows its input box and its
  log (`--log-file`, in Vibest's scratch folder) says `Experiments refreshed after login`, or after 45 seconds. A root
  session's first input is still `agy --prompt-interactive <message>`.
- **typed messages**: Vibest types later messages without clearing the box. A draft may be sent with the message.
  After an observed stop, `Ctrl+E` and 40 `Ctrl+U` presses can erase a draft. See [typed delivery](../../docs/features/inbox.md#s80-a-typed-message-does-not-clear-the-box-first).
- **a plan to review**: agy ends its turn and reports `blocked`. The definition's `planWaits` reads the plan from the
  screen (`/artifact to review` above the box, `? for shortcuts` below it), and vibestd types only what the person
  wrote. See [H10](../../docs/features/harnesses.md#h10-an-agy-session-runs-on-its-reports).
- **agy's own subagents** run their own conversations in the same process and fire the same hooks; only the first
  conversation the process reports goes to vibestd, and one that starts after a `Stop` of it (`/clear`).

## Limits

- agy reports no stop. `vibest interrupt`, a steer, `vibest stop` and `vibest archive` send Esc and read the stop from the
  screen (`⎿ Interrupted ·` below the last prompt), which ends the execution as interrupted. When the screen shows none within 10 seconds, the
  execution stays open. An Esc the person presses in the terminal also leaves it open; the next prompt ends it as
  interrupted and opens another (`promptStartsTurn`).
- Esc skips one question. When agy asks one, Vibest presses Esc again once it is gone and the same turn still runs. Of
  several questions in one form each needs a stop of its own; the stop at the last one ends the turn.
- When Google refuses the feature flags, agy runs no hook at all. When agy works without running the hooks, Vibest says after 60 seconds that nothing was reported and ends the execution
  as `not_started`; it then sees no end of a turn and checks no tool call.
- The launcher passes `--dangerously-skip-permissions`. The hook has a 30-second timeout; a guard that agy skips
  cannot block a tool call.
- Vibest accepts the folder trust dialog and passes `--settings {"allowNonWorkspaceAccess":true}` for this session
  so agy can reach the project folder and scratchpad without adding them to the workspace.
- Vibest does not collect agy usage. A limit reported as an error at `Stop` fails the execution.

## Use

Run `vibest harness setup agy` (or choose agy on the first run) once: it asks to add one entry to
`~/.gemini/config/plugins.json` and writes it only when you answer `y` or `yes`. Until then `vibest harness ls` shows agy
unavailable. The plugin ships inside `@vibest/cli` (`harnesses/agy`, written by its build from `src/plugin.ts`), and
the registered path does not change across updates. Outside a vibest session (no `VIBEST_SESSION_ID`) its hooks report
nothing and allow every tool call; vibest's skills are still listed in every agy session.
