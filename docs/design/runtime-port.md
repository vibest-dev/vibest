# Runtime plugins and environments

The agent runtime is where Agents' terminals live: herdr, herdr-core (`hc`) and rex. vibest owns the
flow (who runs, where, what came back); a runtime owns the terminals in its own environment. The API is
[`packages/plugin/src/builtin/runtime.ts`](../../packages/plugin/src/builtin/runtime.ts); `packages/runtime-herdr` is a runtime plugin
built on it.

## 1. Principles

1. **Simple, clear, extensible.** One interface, `RuntimeDefinition`: few required members, the rest optional. The API
   ships with vibest and has no version of its own: additions are optional members; a breaking change ships in a
   vibest release and plugins update with it. Core checks whether an optional
   member exists, never which runtime it is. One error type with a `code`.
2. **Runtimes are plugins, several at once.** A builtin runtime plugin adds a `RuntimeDefinition` with an `id`
   (`context.runtime.transform((editor) => editor.add(definition))`, beside `context.session.hook`); another builtin plugin may
   replace it the same way (an `add` with the same `id`), and removing the plugin restores what it changed. It is a provider core calls, not a hook listener. herdr, herdr-core (`hc`) and rex ship as builtin
   runtime plugins; a new product is a new plugin, never a core change.
3. **Environments are vibest's, terminals are the runtime's.** Every environment runs its own vibestd, and vibestds reach
   each other over SSH or iroh ([Multiple environments](multi-environment.md)). A runtime manages only the terminals in its own environment; the
   connection to its product (socket, server) is the plugin's, opened and re-opened in its own scope.
4. **Connections go outward only.** vibestd calls runtimes; a runtime does not route requests back to vibestd.
5. **The truth about an execution comes from vibest's harness integration**, not from the runtime.

## 2. Terms

| vibest                                                      | herdr            | rex                     |
| ----------------------------------------------------------- | ---------------- | ----------------------- |
| runtime on a machine                                        | session (socket) | server (`/api/control`) |
| Project's terminals kept together (the runtime decides how) | workspace        | session                 |
| **Terminal**                                                | pane             | block                   |

A runtime manages its own terminals. Its terminal target is an opaque record of nonempty strings. On the wire
`{ runtime, target, environmentId? }` identifies the terminal; the optional UUID says the target is still in
another environment. The session's own `environmentId` is independent of whether a local terminal view exists.

## 3. The interface

[`RuntimeDefinition`](../../packages/plugin/src/builtin/runtime.ts) requires `events`. Its `status` events describe agents;
its `runtime` events describe the runtime itself. Alongside the launch and working directory, `open` takes optional placement hints:
`near` (beside that terminal when possible),
`split` (a split beside `near` instead of a tab of its own, `vibest run --split`), `focus` (the user is waiting to
see it), `target` (where the caller sits in this runtime, the value its own `caller.target` gave; herdr: the
caller's herdr session or socket) and `remote` (another environment's vibestd started the agent, `remote.run`; herdr then opens it in its default
session `default` and ignores `near`); each is the runtime's to honor as it can. `splits` is the dispatch-time side of
that `split` input: set, the runtime can open beside another pane; left unset, dispatch refuses `--split <id>: <runtime> has no split`
before a session row or worktree exists. A refusal from `open` would come after both. herdr and rex set it; hc does not, and
`open`'s `split` is only reached when it is set.

`name` is optional: the word a place uses for this runtime. A place reads `<name> <address>`, or `<name> (not placed)` when the address is empty, and a runtime can format its own remote label. With no `name`, the place uses `id`. herdr leaves `name` unset, so a place says `herdr`. herdr-core sets `herdr-core` and keeps id `hc` (`--runtime hc`, and the id stored on a row, do not change).

What core does when a runtime leaves an optional member out (`RuntimeDefinition` in `packages/plugin/src/builtin/runtime.ts`
is the shape; each `packages/runtime-*` shows how it implements one):

- `agentStatus(terminal)`: [agentState](../../packages/core/src/runtime/registry.ts) returns `unknown`.
- `harnessSessionId(terminal)`: [reconciliation](../../packages/core/src/session/reconcile.ts) skips the conversation id
  lookup. It also skips it when the harness owns the id.
- `present(terminal, info)`: the `label` given to `open`.
- `attach(target, terminal?)`: none.
- `link()`: other environments cannot show its terminals.
- `locate(remote, sessions)`: remote rows say "cannot be shown here". `remote.target` is the SSH address, absent for an
  environment added with an invite code; a runtime that needs it says so in the note.
- `doctor(harnesses)`: `vibest doctor` shows the runtime's status only.
- `sessionTerminals()`: core closes no terminal it did not see a harness exit from. With it, the runtime lists its live
  terminals that carry a session label (`{ terminal, sessionId, close }`); whenever the runtime comes online and when
  vibestd starts, [reconciliation](../../packages/core/src/session/reconcile.ts) runs each `close` under that session's
  lock when the session is known here and has no live process on that terminal (a live process not yet placed counts).
  `close` checks the label again and closes the terminal only while it still names that session and nothing runs in it (hc: its root shell is in front; a herdr-core that has just started does not know what is in front for its first 500 ms, so `close` then waits up to 2 s for its word and looks once more), so a person's editor or build there is left alone. This catches a
  terminal the runtime brought back after its exit was recorded while the runtime was unreachable (I-461). Only hc
  implements it: herdr pane ids are reused after a herdr restart and carry no session label.

How the required members map: herdr `tab.create` (env) + `pane.send_text`, `pane.send_*`, `pane.read`,
`pane.process_info`, `pane.close`; rex `session.new_split` (`command`, env via `/usr/bin/env K=V`), `block.event`,
`terminal.format`, `terminal.process`, `block.close`.

`read(terminal, lines)` with `lines` 0 reads the visible screen only and never asks for scrollback (herdr `pane.read`
source `visible`; herdr-core `terminal.read` with `lines` 0, because a history read wheel-scrolls a full-screen app); core
reads a live agent's screen that way (the startup step, the not-started notice). `lines` N reads the last N lines with
scrollback, for `vibest read` and the last lines an exit notice quotes once the harness has exited.

`link()` and `locate(remote, sessions)` let a runtime show another environment's terminals
([hc](runtime-herdr-core.md), [terminal views](multi-environment.md#terminals-in-other-environments)).
`link` is the runtime's opaque record sent with `remote.hello`. `locate` reads `{ environmentName, target, link }`
(display name, SSH destination and reported link) and a map of session IDs to terminal targets. It returns local
targets, an optional alias (`as`) or note, and `missing` to signal that the mirror needs repair. It does not write.

The [in-memory fake](../../packages/plugin/fakes/fake-runtime.ts) models herdr: after the harness exits, its record
still lets `harnessSessionId` answer while `agentStatus` fails with `not_found`. A reused pane id names a new pane,
not the agent that died in it. A resume moves the named agent to the new terminal. Closing the last pane closes its
workspace, and a main checkout's workspace takes its linked worktrees' workspaces with it.

`RuntimeError.code`: `not_found`, `busy`, `unreachable` (transient, retried), `incompatible` (needs the user),
`failed` (anything else). `events` carries at least `exited` for each terminal whose program ended or that closed, and
`{ type: "runtime", status }` with the runtime's own status (`{ status: "online" }` or `{ status: "offline" | "blocked", reason }`):
first the current one, as soon as the stream is subscribed, then each change, and only a change. `Runtime.makeEvents(initial)`
gives a runtime the stream, `publish` for terminal events and `status` that pushes only a different status.
A runtime with `locate` sends `{ type: "mirrors" }` when its product says that what `locate` answers may be another now. A runtime
whose own connection is its source reports it: subscribed is online, a lost or refused connection is offline with the
reason, a connected but incompatible product is blocked with the reason; it never polls. herdr reports once at start
(on `PATH` online, otherwise offline), and a herdr session restart as offline then online. On failure of the stream core
marks the runtime offline, logs and resubscribes with capped exponential backoff, starting over after each status.
`agentStatus` returning `not_found` means the agent is absent.

vibestd keeps one table of runtime statuses keyed by environment and runtime
([registry](../../packages/core/src/runtime/registry.ts)). This environment's rows come from each runtime's `events`,
with the runtime's `link()` read when it comes online and again for each `remote.hello` it answers, because a link
describes a live server that can start after the runtime came online; another environment's rows come from its `remote.hello` and
then from its `runtime.status` events over the open link (a lost link leaves them). `server.ping`, `vibest doctor`,
`vibest environment ls`, the online check before a launch, terminal views of other environments and reconcile read
the table; nothing calls the runtime to ask. The one exception is the online check before a launch: when the row is
missing or not online, core calls the runtime's optional `recheck()` when it has one (hc and Rex wake their follow loop
out of its backoff wait at once, `RuntimeEvents.recheck`) and waits up to 3 s for the runtime's next status before
failing, so a first launch on a just-started vibestd, right after the person started the server, or while herdr reports
a session restart as offline then online does not fail. Each change publishes one `runtime.changed` Bus event; this environment's
changes reach `event.subscribe` as `runtime.status`. Reconcile reads a runtime's terminals again each time it comes
online.

`run(terminal, launch)` starts a program in an existing terminal once its shell is ready. Without `run`,
[session.launch](../../packages/core/src/session/entry.ts) fails with `SessionLaunchFailed` before opening the pane.
`present` gets `session`, `projectId` and `title` when a root session starts, and `agent`, `harness`, `title`, `definition`,
`session`, `project` and `live` from `Launcher.show`; any other key is the caller's own, and a runtime shows only the keys it knows.

Unit tests use fake clients, connections or sockets instead of installed runtimes.

## 4. Choosing a runtime

Several runtimes can run in one environment. Core routes terminal operations by the session's runtime `id`;
the runtime owns its connections to its product.

- A runtime definition may carry a `caller` (`RuntimeCaller`): the environment variables its terminal sets, and how to
  read the terminal (and optionally a runtime target) from those values. Definitions declare no priority;
  registration order decides. Without `--runtime`, vibest uses the runtime of the terminal it was started in. When a
  terminal carries both herdr-core and herdr variables (they are inherited), hc wins because the builtin
  vibest.runtime-herdr-core registers before vibest.runtime-herdr. The CLI and core name no runtime id or variable for detection:
  vibestd reads the callers of the registered definitions (`Runtimes.callers`), so another runtime plugin needs no
  change to be detected. The CLI sends its environment to vibestd, which keeps only the keys some definition's caller
  declared and asks that definition for the runtime target. `--runtime-session` is an opaque runtime session name.
  Every declared variable set and non-empty means vibest is inside that runtime. One match: that runtime. Several: the
  first registered wins. Builtins come first, then the plugins directory, then vibest.json
  in the order written. No process tree, tty match, ancestor walk, or detection RPC, and no fallback to herdr or to
  whichever runtime is the only one online. Whenever the registered definitions change, vibestd drops every caller
  variable they declare from its own environment (the platform's `HostEnv.drop`), so a process it starts does not
  inherit a runtime's variables. A plugin cannot read its own caller variables inside vibestd, because those are
  removed; it connects through another variable, as hc uses `HC_SOCKET` rather than `HC_TERMINAL_SOCKET`.
- The root session (`vibest`) starts in that terminal. `vibest --runtime <id>` overrides the detection and, when this
  terminal is not that runtime's, opens one there. None detected and no `--runtime`: vibestd refuses, saying to pass
  `--runtime`. The CLI then tries `defaultVibestRuntime` from vibest.json (written by `vibest config set defaultVibestRuntime <runtime>` or by
  this choice), and on an interactive terminal without one it offers the runtimes found (or, with none,
  to install herdr-core with a `[Y/n]`, so Enter installs it) and asks vibestd again with that `--runtime`. So the order is `--runtime`,
  the caller's terminal, `defaultVibestRuntime`, the interactive choice. The prompts and the install run in the CLI only;
  vibestd never asks or installs.
- A subagent (`vibest run`) takes `--runtime <id>` on `session.run`. Without it, it runs in its parent's runtime. With
  `--split` and no `--runtime`, it runs in that session's runtime instead, so the pane can open beside it. An explicit
  `--runtime` that names another runtime is refused, and so are `--runtime-session` and placement in another environment. A runtime that does not split,
  such as hc, refuses `--split` and says so. `--worktree` does not choose
  the runtime: `--runtime` and `--runtime-session` still place the pane, and remote placement is refused because the directory stays here. The parent lookup includes root sessions. If the runtime that was chosen is not online, the start fails with the
  runtime's reason. No other fallback.
- vibest.json's `runtime` key is not a choice. vibestd ignores it and `vibest doctor` says to pass `--runtime` or set `defaultVibestRuntime`.
- Core checks after the chain: the chosen runtime online in that environment, else refuses with the reason. vibest never
  installs a runtime; only the CLI's bare `vibest` does, after the user answers yes or presses Enter.

## 5. Agent state, one direction

- [Harness integrations](../../.agents/rules/harness-integration.md) send `hook.prompt` and `hook.executionEnd` over HTTP on
  `vibest.sock`. Core records matched outcomes and replies. Neither an idle terminal nor a process exit proves success.
  An interrupt ([`vibest interrupt`](../../packages/core/src/session/delivery.ts), a steered send, stop, archive) is
  confirmed only when the open execution ends through its end hook (completed, failed or interrupted) within the stop
  wait. The terminal status never confirms a stop; it only decides whether the stop key is pressed once more, after the
  first one took a question of the harness away and the same execution is still open. A harness that reports no stop (agy) says in its definition how its screen
  shows one (`interrupt.stopped`); core reads the screen during the stop wait and ends the execution interrupted when it
  does. Unconfirmed, the command says so and the execution is unchanged.
- Every runtime supplies `events`. Core [subscribes](../../packages/core/src/runtime/registry.ts) rather than polling in
  the background. It retries a failed stream, not a cancelled subscription. Core [reconciles](../../packages/core/src/session/reconcile.ts)
  at startup and each time the runtime comes online. An unknown [agent status](#3-the-interface) does not confirm message pickup.
  The registry follows every committed change: a definition that appears starts its event merge and reports its status, one
  that is removed (its transform disposed or its plugin unloaded) stops its merge and leaves the status table.
- Status and execution are two fields with one writer each: `status` is what the terminal last reported through OSC 7501
  (the runtime's `agentStatus`, passed through), and the execution is opened by the prompt hook and closed by the
  execution-end hook. An execution event never changes the status, and a status report never opens or accepts an
  execution. One reading puts the two together, [`SessionLive.afterTurn`](../../packages/core/src/session/live.ts): `working` counts as `idle` once the turn of a
  harness with `promptStartsTurn` completed, failed or was interrupted. `session.status` and the delivery of messages both read through it. What
  a harness says after a failed turn instead of `error` is its `failureStatus` (Claude Code and Grok `blocked`, OpenCode
  `idle`): while its last turn failed and no request and no attention item is open, that word counts as `error` in
  `session.status` and in a session's `needs`, which is then `look` or nothing instead of `answer`. The stored status
  stays the terminal's. Executions open and close only through hooks, an interrupt and the process exit: no status report
  opens, accepts or closes one. A harness that misses its end hook leaves the execution open until its next end hook or the
  process exit, and queued messages wait for it. A definition whose `promptStartsTurn` is set (agy, which sends no
  `Stop` after an Esc the person pressed) reports a prompt only at the start of a turn: a prompt hook that arrives while a started
  execution is open ends that execution interrupted, with no reply, and opens a new one; an open execution not yet
  started (a message vibest typed) is started instead. A later end hook without an execution id ends only the newest. Reconciliation cannot reconstruct a missing reply. A [late report](../features/sessions.md#s5-reading-sessions) naming that
  execution can settle it, never a newer one. Core [does not guess](../../packages/core/src/session/transition.ts) when
  a report without an execution id could belong to an earlier unresolved execution of the same process; one that never
  started is none once the harness has reported a later one. A prompt hook that arrives while vibest still types a message
  is that message's when it has no text or holds the message's; any other is left out. One that arrives after the confirm
  time takes the message along into the execution it opens when it holds the message's text. The confirm time of a message does
  not run while the terminal reports `blocked`: the harness shows a dialog, such as the pages of its first start.
- First input in the launch: a harness definition's `promptArgs` are the arguments after which the first message always comes last. `Harness.harnessArgv` (`@vibest/plugin`) is the only
  place that joins a definition's arguments and a message: always `[binary, ...launchArgs, ...promptArgs, message]`,
  so no option that takes several values can swallow the message. `open` and `run` receive `launch: { harness, argv, prompt?, env }` instead of a wrapped argv: `argv` is that harness argv with the message text last (when `env` has `VIBEST_CLI_PATH`, it is run as `sh -c 'PATH=${VIBEST_CLI_PATH%/*}:$PATH exec "$@"' sh <harness argv>`, so whichever way a runtime starts it, after any login shell, the harness finds the vibest that started it first on `PATH`), `prompt` is the first message, `env` and `launchEnv` are `Harness.harnessEnv`: `env` is the definition's `launchEnv`, then the `PATH` the harness was checked on ([H8](../features/harnesses.md#h8-every-shipped-harness-is-loaded)), then the caller's `--env` over both, then the session's `VIBEST_*` over all. The system prompt is text inside `argv` (or the harness's env), so `argv` can be run as it is. A runtime that types a line calls `launchLine(launch)` (`@vibest/plugin`, re-exported from core), which writes `first-input.md` and returns `env -u OSC7577_TOKEN <identity pairs> <launch.launchEnv pairs> sh -c 'm=$(cat -- "$0") || exit 1; exec "$@" "$m"' <first-input.md> <binary> <args...> <promptArgs...>`: run through sh, that line yields exactly `launch.argv`. `launch.launchEnv` is the definition's own `launchEnv` (also in `env`), so a typed or login-shell launch still sets it after the shell (`OPENCODE_CONFIG_CONTENT` reaches a detached OpenCode, I-473) and it wins over the same variable from the shell or the caller's `--env`; `launchLine` and `typedLine` (with its `launch.sh`) never carry a caller's `--env` or `PATH`: herdr and herdr-core pass both as the terminal's env (the pane env, the `terminal.run` env), and the rc's `PATH` stays. Rex has no env option for a terminal, so its runtime puts the whole `launch.env`, `--env` and `PATH` included, in the arguments of the command it opens (`/usr/bin/env K=V …`, [runtime-rex.md](runtime-rex.md)). The harness never gets the terminal's OSC 7577 resume token: a harness that registers its own resume command (Pi does) would otherwise be run again by herdr-core when its core restarts, without vibest's identity variables, where vibest cannot see it; vibest restarts a session itself, on its next input ([herdr-core.md](../features/herdr-core.md), S68, S88). A runtime that types into a shell calls `typedLine(launch)` instead: it writes that line to `launch.sh` beside `first-input.md` and returns the short line `sh <launch.sh>`, because a tty in canonical mode, before the shell has entered its line editor, keeps only the first 1024 bytes of a line and drops the rest with the newline (a Claude launch with its `--allowedTools` is longer). A runtime that can exec an argv may use `launch.argv` directly; herdr-core runs the `launchLine` argv in the user's login shell through `terminal.run` for a new terminal ([runtime-herdr-core.md](runtime-herdr-core.md#terminals)), so the `PATH` pin runs after the login rc, and types `typedLine` only for `run`. Every start goes through one function
  (`Launcher.launching`): it builds the argv and, for a first input, opens the execution and hands the message to it
  after the process is recorded and before it starts, so a report the harness sends at once finds it. If that start fails (the terminal does not open), the execution it opened is closed
  `not_started` unless the harness already ended it, so a later message resumes the session again. vibestd then
  waits for the harness's report to accept it, answering the definition's startup dialogs meanwhile; no report within
  the ready timeout ends it `not_started`. Every harness has one: Claude, Pi and grok take `--` (Claude's
  `--allowedTools` would otherwise swallow the message), agy `--prompt-interactive`, OpenCode `--prompt`. A definition with
  `takesFirstMessage` (agy, whose hooks do not run before its feature flags have arrived, and Kimi Code, which takes no
  prompt as an argument) is started without the message, by
  `Launcher` and in a handoff; vibestd types it once
  that step says so, which reads the screen and the log file that `launchArgs` got as `logFile`. A root start keeps its first input in the argv,
  except for a definition with no `promptArgs` (Kimi Code): there it is typed the same way, and a harness that never
  gets that far ends its execution `not_started`, with the text kept on the session. No other start waits for a ready
  report first, and messages to a running process keep their own delivery (typed or pulled). When `vibest upgrade`
  stops a process mid-execution, it queues the continue notice as an input; Dispatch resumes the same
  harness session with it as the launch's first message, and the process continues the interrupted work. The root session's first input (`ROOT_FIRST_INPUT` in `session/entry.ts`, given to a harness that takes
  the system prompt in a prompt) goes the same way: `startRoot` opens its execution with the
  process, and `Launch.sessionCommand` puts it in the launch argv or, for a definition with no `promptArgs`, hands it to
  `Launcher.typeFirst`.
- Every start names its process: every launch line carries `VIBEST_PROCESS_ID=<n>` among its identity pairs (`launchLine`).
  Every start, a resume too, runs in a terminal opened for it, or in the one a person typed bare `vibest` in; vibest closes
  it when the harness ends ([S68](../features/herdr-core.md#s68-a-terminal-belongs-to-its-harness-run)). A plugin that keeps state per process (agy's root conversation) needs no special case.
- Ready for input follows from the definition's `delivery`: a pulling harness is ready on its plugin's ready report;
  a typed one on the ready report, the runtime showing the terminal at rest (`idle`, `done` or `error`), or, on a terminal with no status, an execution it already ended (a terminal blocked on a dialog is not ready; the definition's `startup` step answers the dialogs it knows). A process that exits before its execution ends
  loses the execution, as today. A first start stops waiting for its pickup when its harness is gone:
  after subscribing to terminal exits it asks the runtime whether the terminal still runs the session's current
  process, on every poll and on each exit of that terminal. Only the shell counts as gone once the start was
  confirmed (the harness reported ready or the runtime was seen running it); before that it means a typed command has
  not started yet. The wait then signals
  the exit with the process bound, so it is recorded
  once the start releases the session lock instead of after the ready timeout. When a harness exits with an execution it never started working on, the exit notice to
  its creator says so and carries the last 10 lines of its terminal.
- The input box is the person's: vibestd never clears it before it types a message (a first task, delivered messages,
  a retype). Not clearing first does not keep an unsent draft unsent. A harness definition's `clearKeys` are sent in one case only. The open execution must be the one tracked in memory: `Typed.prompt` when a message or retype is typed, or `openFirst` when the launch's first message is in the argv (agy's `--prompt-interactive` included). The harness echoing that text as a submitted prompt does not change the tracking. The definition must interrupt by keys, and the stop must be observed: the execution completed, failed, or was interrupted through its end hook, or as its screen shows it (agy), within the stop wait; the terminal status never confirms a stop. `session.interrupt`, a steered `session.send`, `session.stop`, and `session.archive` call that interrupt. The keys remove the prompt the harness may draw back (grok does when the interrupt lands before it starts working). A draft the person typed while that execution ran can be erased with them. An unobserved stop sends no keys. grok's `clearKeys` are `ctrl+a` then `ctrl+k`.
- Known and accepted, not handled: on herdr-core a typed message waits behind a person's draft only for the core's own
  hold (measured from the person's last key); a draft left unsent past it is submitted together with the delivered
  message. On runtimes without a hold (herdr, Rex) the message is typed after whatever draft is in the box and
  submitted with it. A draft a person types while a tracked execution is running is erased by the `clearKeys`
  when an interrupt of that execution is observed.

### Terminal status ownership

One terminal has one status writer: a harness with native OSC 7501 support owns its reports.
Pi added native reporting in 1.1.0 (upstream #10607, commit `503c60552`): working for runs/compaction, blocked for
dialogs/login, done on success, error on failure, idle at startup/abort. Its renderer owns permission/question/auth
kinds and restores the prior state when a dialog closes. Vibest writes no Pi status and leaves its supported
`PI_PROGRAM_STATUS=0|1` override alone. Older Pis have no fallback status writer.
Pi UI widget kinds describe how a prompt is drawn, not why it blocks, so vibest never maps them to permission,
question or auth; an unknown blocked reason would omit kind, and native reports are left unchanged.

The agy integration is described in [its README](../../packages/harness-agy/README.md). agy reports OSC 7501 itself
since 1.4.0, seen with 1.6.4 on herdr-core: `working`, `done`, and `blocked` while a question or a permission is open in its
terminal, and also after a turn that left a plan to review. Its definition's `planWaits` says from the screen that this plan
is what waits. The person's messages are then typed with `send`'s `force`, because herdr-core otherwise refuses text
for a blocked program. The screen is read right before. Vibest forces one other text: a message for Grok after a turn that
failed, because Grok reports `blocked` after refused credentials while its input box is open. Its definition's
`blockedByFailure` says from the screen, also read right before, that the box is open and empty; else the message waits in
the list, as on Grok's `/login` screen. Classic herdr detects its state from its screen (it finds agy
by process name). With the cursor on the last line, its
`clearKeys` (`ctrl+e`, then `ctrl+u` 40 times) empty a box of up to 20 lines; Esc and Ctrl+C leave the box as it is.

Claude Code owns its OSC 7501 output; vibest adds no second writer. Claude negotiates support with the terminal
and reports native `working`, `blocked` (including permission/question/auth kinds), `done`, interrupted `idle`,
and `error`. vibest passes each through as the session's `status`, except `blocked` after a failed turn (`failureStatus`, see
[section 5](#5-agent-state-one-direction)); `done` and `error` are not folded into `idle`. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` disables this native reporting too.
Live-checked on Claude Code 2.1.318 and 2.1.319; older versions have no guaranteed coverage or fallback writer.

Native statuses (Pi's and Claude's OSC 7501 reports to herdr-core) are the harness's and herdr-core's protocol, not
vibest's, and no E2E check asserts them. `pnpm e2e G7` runs a real Pi subagent through a test-only runtime plugin into
its own herdr-core (HOME, HC_SESSION, HC_SOCKET and XDG directories under the test root) and checks only that the
subagent starts there and its result arrives. The fixture is not a shipped runtime adapter.

Caller detection is the environment keys in §4. Do not forge a herdr identity in E2E. Terminal status must not inherit the coordinator exclusion used
for result reporting.
