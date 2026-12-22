# Runtime plugins and environments

The agent runtime is where Agents' terminals live: herdr, herdr-core (`hc`) and rex today, tern and other products later. vibest owns the
flow (who runs, where, what came back); a runtime owns the terminals in its own environment. The API is
[`packages/plugin/src/builtin/runtime.ts`](../../packages/plugin/src/builtin/runtime.ts); `packages/runtime-herdr` is a runtime plugin
built on it. This replaces the herdr-shaped `RuntimeClient` (architecture §10) and answers open
question 3 (§12, §17).

## 1. Principles

1. **Simple, clear, extensible.** One interface, `RuntimeDefinition`: eight required members, the rest optional. The API
   ships with vibest and has no version of its own: additions are optional members; a breaking change ships in a
   vibest release and plugins update with it. Core checks whether an optional
   member exists, never which runtime it is. One error type with a `code`.
2. **Runtimes are plugins, several at once.** A runtime plugin adds a `RuntimeDefinition` with an `id`
   (`context.runtime.transform((editor) => editor.add(definition))`, beside `context.session.hook`); another plugin may
   replace it the same way (an `add` with the same `id`), and removing the plugin restores what it changed. It is a provider core calls, not a hook listener. herdr, herdr-core (`hc`) and rex ship as builtin
   runtime plugins; a new product is a new plugin, never a core change.
3. **Environments are vibest's, terminals are the runtime's.** Every environment runs its own vibestd, and vibestds reach
   each other over vibest's own ssh pipe (§6). A runtime manages only the terminals in its own environment; the
   connection to its product (socket, server) is the plugin's, opened and re-opened in its own scope.
4. **Connections go outward only.** vibestd calls runtimes; a runtime does not route requests back to vibestd.
5. **The truth about an execution comes from vibest's harness integration**, not from the runtime.

## 2. Terms

| vibest                                                      | herdr            | rex                     | tern           |
| ----------------------------------------------------------- | ---------------- | ----------------------- | -------------- |
| runtime on a machine                                        | session (socket) | server (`/api/control`) | session daemon |
| Project's terminals kept together (the runtime decides how) | workspace        | session                 | session        |
| **Terminal** `{ id }`                                       | pane             | block                   | block          |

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
- `locate(remote, sessions)`: remote rows say "cannot be shown here".
- `doctor(harnesses)`: `vibest doctor` shows the runtime's status only.
- `sessionTerminals()`: core closes no terminal it did not see a harness exit from. With it, the runtime lists its live
  terminals that carry a session label (`{ terminal, sessionId, close }`); whenever the runtime comes online and when
  vibestd starts, [reconciliation](../../packages/core/src/session/reconcile.ts) runs each `close` under that session's
  lock when the session is known here and has no live process on that terminal (a live process not yet placed counts).
  `close` checks the label again and closes the terminal only while it still names that session and nothing runs in it (hc: its root shell is in front), so a person's editor or build there is left alone. This catches a
  terminal the runtime brought back after its exit was recorded while the runtime was unreachable (I-461). Only hc
  implements it: herdr pane ids are reused after a herdr restart and carry no session label.

The planned tern runtime would bind `events` to `tern events`, `agentStatus` to OSC 7501 on the window side, `present` to
`rename` and `attach` to `tern`.

How the required members map: herdr `tab.create` (env) + `pane.send_text`, `pane.send_*`, `pane.read`,
`pane.process_info`, `pane.close`; rex `session.new_split` (`command`, env via `/usr/bin/env K=V`), `block.event`,
`terminal.format`, `terminal.process`, `block.close`; tern `split|new tab -- argv` (env via `/usr/bin/env`), `send`,
`capture`, `process --json`, `close`.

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
gives a runtime the stream, `publish` for terminal events and `status` that pushes only a different status. A runtime
whose own connection is its source reports it: subscribed is online, a lost or refused connection is offline with the
reason, a connected but incompatible product is blocked with the reason; it never polls. herdr reports once at start
(on `PATH` online, otherwise blocked), and a herdr session restart as offline then online. On failure of the stream core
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
online, which is what a runtime's `reset` did before.

Migration for a runtime plugin (beta): `status()` is gone and so is the `reset` event. Push the status on `events`
instead: replace `PubSub` plus `Runtime.eventsFrom` with `Runtime.makeEvents(initial)`, publish terminal events with
its `publish`, call its `status` where the old code published `reset` (online after subscribing again, offline or
blocked with the reason when the connection is lost or incompatible), and drop `status` from the definition.

`run(terminal, launch)` starts a program in an existing terminal once its shell is ready. Without `run`,
[session.launch](../../packages/core/src/session/entry.ts) fails with `SessionLaunchFailed` before opening the pane.
`present` gets `agent`, `harness`, `title`, `definition` and `session` for the terminal and `project` and `live` for the
project's workspace; any other key is the caller's own, and a runtime shows only the keys it knows.

Unit tests use fake clients, connections or sockets instead of installed runtimes.
The `runtimeContract` helper in `@vibest/plugin/testing` checks required members, then each optional one present. It is framework-free and fails with
`ContractFailure` naming the member and why, so a test file or a CLI check can drive it. `attach` is
checked as a member only, never run. The suite types into the shell `open` started, so a read proves the program ran
rather than its own echoed command; it follows `events` from the start, so a program that ends on its own is seen
without a `close`, and `process` on it reports `running: false`, then `not_found` once the terminal is gone.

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
  first registered wins. Builtins come first (herdr-core before herdr), then the plugins directory, then vibest.json
  in the order written. No process tree, tty match, ancestor walk, or detection RPC, and no fallback to herdr or to
  whichever runtime is the only one online. Whenever the registered definitions change, vibestd drops every caller
  variable they declare from its own environment (the platform's `HostEnv.drop`), so a process it starts does not
  inherit a runtime's variables. A plugin cannot read its own caller variables inside vibestd, because those are
  removed; it connects through another variable, as hc uses `HC_SOCKET` rather than `HC_TERMINAL_SOCKET`.
- The entry session (`vibest`) starts in that terminal. `vibest --runtime <id>` overrides the detection and, when this
  terminal is not that runtime's, opens one there. None detected and no `--runtime`: vibestd refuses, saying to pass
  `--runtime`. The CLI then tries `defaultVibestRuntime` from vibest.json (written by `vibest config set defaultVibestRuntime <runtime>` or by
  this choice), and on an interactive terminal without one it offers the runtimes found (or, with none,
  to install herdr-core with a `[Y/n]`, so Enter installs it) and asks vibestd again with that `--runtime`. So the order is `--runtime`,
  the caller's terminal, `defaultVibestRuntime`, the interactive choice. The prompts and the install run in the CLI only;
  vibestd never asks or installs. A terminal vibestd opened is marked `--in-parent` and already names `--runtime`; that name wins over
  another runtime's variables the shell inherited.
- A subagent (`vibest run`) takes `--runtime <id>` on `session.run`. Without it, it runs in its parent's runtime. With
  `--split` and no `--runtime`, it runs in that session's runtime instead, so the pane can open beside it. An explicit
  `--runtime` that names another runtime is refused, and so are `--runtime-session` and placement in another environment. A runtime that does not split,
  such as hc, refuses `--split` and says so. `--worktree` does not choose
  the runtime: `--runtime` and `--runtime-session` still place the pane, and remote placement is refused because the directory stays here. The parent lookup includes the entry session, because
  `getSession` leaves the live entry row out. If the runtime that was chosen is not online, the start fails with the
  runtime's reason. No other fallback. A user plugin on `session.start.before` may still return a `runtime`. A runtime
  already set stands.
- vibest.json's `runtime` key is not a choice. vibestd ignores it and `vibest doctor` says to pass `--runtime` or set `defaultVibestRuntime`.
- Core checks after the chain: the chosen runtime online in that environment, else refuses with the reason. vibest never
  installs a runtime; only the CLI's bare `vibest` does, after the user answers yes or presses Enter.

## 5. Agent state, one direction

- [Harness integrations](../../.agents/rules/harness-integration.md) send `hook.prompt` and `hook.executionEnd` over HTTP on
  `vibest.sock`. Core records matched outcomes and replies. Neither an idle terminal nor a process exit proves success.
  An interrupt ([`vibest interrupt`](../../packages/core/src/session/delivery.ts), a steered send, stop, archive) is
  confirmed only when the open execution ends through its end hook (completed, failed or interrupted) within the stop
  wait; the terminal status is not read. Unconfirmed, the command says so and the execution is unchanged.
- Every runtime supplies `events`. Core [subscribes](../../packages/core/src/runtime/registry.ts) rather than polling in
  the background. It retries a failed stream, not a cancelled subscription. Core [reconciles](../../packages/core/src/session/reconcile.ts)
  at startup and each time the runtime comes online. An unknown [agent status](#3-the-interface) does not confirm message pickup.
- Status and execution are two fields with one writer each: `status` is what the terminal last reported through OSC 7501
  (the runtime's `agentStatus`, passed through), and the execution is opened by the prompt hook and closed by the
  execution-end hook. An execution event never changes the status, and a status report never opens or accepts an
  execution. Executions open and close only through hooks, an interrupt and the process exit: no status report
  opens, accepts or closes one. A harness that misses its end hook leaves the execution open until its next end hook or the
  process exit, and queued messages wait for it. A definition whose `promptStartsTurn` is set (agy, which sends no
  `Stop` after an Esc) reports a prompt only at the start of a turn: a prompt hook that arrives while a started
  execution is open ends that execution interrupted, with no reply, and opens a new one; an open execution not yet
  started (a message vibest typed) is started instead. A later end hook without an execution id ends only the newest. Reconciliation cannot reconstruct a missing reply. A [late report](../features/sessions.md#s5-reading-sessions) naming that
  execution can settle it, never a newer one. Core [does not guess](../../packages/core/src/session/transition.ts) when
  a report without an execution id could belong to an earlier unresolved execution of the same process.
- First input in the launch: a harness definition's `promptArgs` are the arguments after which the first message always comes last. `Harness.harnessArgv` (`@vibest/plugin`) is the only
  place that joins a definition's arguments and a message: always `[binary, ...launchArgs, ...promptArgs, message]`,
  so no option that takes several values can swallow the message. `open` and `run` receive `launch: { harness, argv, prompt?, env }` instead of a wrapped argv: `argv` is that harness argv with the message text last (when `env` has `VIBEST_CLI_PATH`, it is run as `sh -c 'PATH=${VIBEST_CLI_PATH%/*}:$PATH exec "$@"' sh <harness argv>`, so whichever way a runtime starts it, after any login shell, the harness finds the vibest that started it first on `PATH`), `prompt` is the first message, `env` and `launchEnv` are `Harness.harnessEnv`: `env` is the definition's `launchEnv`, then the caller's `--env` over it, then the session's `VIBEST_*` over both. The system prompt is text inside `argv` (or the harness's env), so `argv` can be run as it is. A runtime that types a line calls `launchLine(launch)` (`@vibest/plugin`, re-exported from core), which writes `first-input.md` and returns `env -u OSC7577_TOKEN <identity pairs> <launch.launchEnv pairs> sh -c 'm=$(cat -- "$0") || exit 1; exec "$@" "$m"' <first-input.md> <binary> <args...> <promptArgs...>`: run through sh, that line yields exactly `launch.argv`. `launch.launchEnv` is the definition's own `launchEnv` (also in `env`), so a typed or login-shell launch still sets it after the shell (`OPENCODE_CONFIG_CONTENT` reaches a detached OpenCode, I-473) and it wins over the same variable from the shell or the caller's `--env`; `launchLine` and `typedLine` (with its `launch.sh`) never carry a caller's `--env` or `PATH`: herdr and herdr-core pass both as the terminal's env (the pane env, the `terminal.run` env), and the rc's `PATH` stays. Rex has no env option for a terminal, so its runtime puts the whole `launch.env`, `--env` and `PATH` included, in the arguments of the command it opens (`/usr/bin/env K=V …`, [runtime-rex.md](runtime-rex.md)). The harness never gets the terminal's OSC 7577 resume token: a harness that registers its own resume command (Pi does) would otherwise be run again by herdr-core when its core restarts, without vibest's identity variables, where vibest cannot see it; vibest restarts a session itself, on its next input ([herdr-core.md](../features/herdr-core.md), S68, S88). A runtime that types into a shell calls `typedLine(launch)` instead: it writes that line to `launch.sh` beside `first-input.md` and returns the short line `sh <launch.sh>`, because a tty in canonical mode, before the shell has entered its line editor, keeps only the first 1024 bytes of a line and drops the rest with the newline (a Claude launch with its `--allowedTools` is longer). A runtime that can exec an argv may use `launch.argv` directly; herdr-core runs the `launchLine` argv in the user's login shell through `terminal.run` for a new terminal ([runtime-herdr-core.md](runtime-herdr-core.md#terminals)), so the `PATH` pin runs after the login rc, and types `typedLine` only for `run`. Every start goes through one function
  (`Launcher.launching`): it builds the argv and, for a first input, opens the execution and hands the message to it
  after the process is recorded and before it starts, so a report the harness sends at once finds it. If that start fails (the terminal does not open), the execution it opened is closed
  `not_started` unless the harness already ended it, so a later message resumes the session again. vibestd then
  waits for the harness's report to accept it, answering the definition's startup dialogs meanwhile; no report within
  the ready timeout ends it `not_started`. Every harness has one: Claude, Pi and grok take `--` (Claude's
  `--allowedTools` would otherwise swallow the message), agy `--prompt-interactive`. A start never waits for a ready
  report first, and messages to a running process keep their own delivery (typed or pulled). When `vibest upgrade`
  stops a process on an outdated integration mid-execution, it queues the continue notice as an input; Dispatch resumes the same
  harness session with it as the launch's first message, and the process continues the interrupted work. The entry session's first input (`ENTRY_FIRST_INPUT` in `session/entry.ts`, given to a harness that takes
  the system prompt in a prompt) is in its launch argv the same way: `startEntry` opens its execution with the
  process, and `entryCommand` builds the line with `Harness.harnessArgv`.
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
  a retype). Not clearing first does not keep an unsent draft unsent. A harness definition's `clearKeys` are sent in one case only. The open execution must be the one tracked in memory: `Typed.prompt` when a message or retype is typed, or `openFirst` when the launch's first message is in the argv (agy's `--prompt-interactive` included). The harness echoing that text as a submitted prompt does not change the tracking. The definition must interrupt by keys, and the stop must be observed: the execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status is not read. `session.interrupt`, a steered `session.send`, `session.stop`, and `session.archive` call that interrupt. The keys remove the prompt the harness may draw back (grok does when the interrupt lands before it starts working). A draft the person typed while that execution ran can be erased with them. An unobserved stop sends no keys. grok's `clearKeys` are `ctrl+a` then `ctrl+k`.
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

Antigravity (`agy`) loads vibest's plugin from `~/.vibest/harnesses/agy`, registered once in
`~/.gemini/config/plugins.json` by `vibest harness setup agy` with the user's consent (agy has no launch flag that loads
a plugin's hooks, and an `--add-dir` folder reorders agy's workspace); `~/.vibest/harnesses` is a versionless link
vibestd points at the install's `harnesses`, so an update does not break the entry. The folder's `vibest/` holds `plugin.json`, `hooks.json`, `hook.sh` and the builtin skills. Its hooks run
`hook.sh` with the plugin root as working directory: `SessionStart` (agy runs it after the first input, with the
`conversationId`) and `PreInvocation` (before each model call) post to `POST /api/hook/agy/prompt` on `$VIBEST_HOME/vibest.sock`, which records
the conversation. Only a `PreInvocation` with `invocationNum` 0 (the first model call of a turn) is a prompt: with no
execution open it opens and starts one for the person's turn, whose text it does not carry; it starts an open execution
vibest typed; and, since agy's definition sets `promptStartsTurn`, it ends an open execution that already started
interrupted (no reply) and opens a new one. agy on herdr-core writes no OSC 7501 and has no ready hook, so its
readiness and busy state follow from these executions; `Stop` posts to `POST /api/hook/agy/execution-end`, the
execution end, `failed` when agy names an `error`. The reply is not in the `Stop` payload: vibestd reads the `transcriptPath`
that this `Stop` names, on the machine that received the hook (a session in another environment keeps its transcript there, and
the hook is posted to that environment's `vibest.sock`). The reply is reset on each `MODEL` `PLANNER_RESPONSE` after the last `USER_INPUT`: the step's `content` when it
is `DONE`, has no `tool_calls`, and `content` is a string, and empty otherwise. It is empty, and the execution still ends,
when that path is missing, relative, unreadable, or the file is not in that shape, so an agy format change shows as no
reply rather than the wrong text. `vibest read` still shows the terminal. Hooks carry no marker for agy's own
subagents, which run their own conversations in the same process: `hook.sh`
forwards `prompt` and `stop` only for the first conversation the process reports (kept in
`$TMPDIR/vibest-<uid>/agy-<session>-<process>`). agy fires no hook when the person presses Esc: the execution
stays open until the person's next prompt (which ends it interrupted, as above) or the process exit. `vibest interrupt`
presses Esc as well, so it is not confirmed and the execution stays open. vibest writes
nothing to the terminal for agy and sets no `--settings`: classic herdr detects agy's state from its screen (it finds agy by
process name: vibest types every command line), and on herdr-core agy writes no OSC 7501, so its status is `unknown` and its
`execution` alone says whether it works. The added folder shows in agy's workspace list and the agent can read it, as Claude's `--plugin-dir`
files. `PreToolUse` posts to `POST /api/hook/agy/guard`; the definition's `guardCall` turns agy's tool call
into the guard's shape (`run_command` as `Bash`, `read_file` as `Read`, `write_file` as `Write`, `edit_file` as `Edit`,
and the older names agy documents), and `deny` stops the call (agy shows the reason only in the expanded tool row). A
failed post answers `deny` from `hook.sh` with the reason `vibest harness hook` gave, but the guard is fail-open where agy is: a hook agy cannot start, or one
that passes its 30 s timeout, is skipped and the tool runs; and sessions run with `--dangerously-skip-permissions`, so
nothing else asks first. agy's `clearKeys` (the tracked open execution, including `openFirst` for its argv prompt, after an observed stop: that execution ended through its end hook within the stop wait) are `ctrl+e` and then `ctrl+u` 40 times: `ctrl+u` empties the line before the
cursor and, at a line's start, joins it to the line above, so this empties a box of up to 20 lines whose cursor is on its
last line (a long paste is one `[Pasted text]` line); Esc and Ctrl+C leave agy's box as it is.

Claude Code owns its OSC 7501 output; vibest adds no second writer. Claude negotiates support with the terminal
and reports native `working`, `blocked` (including permission/question/auth kinds), `done`, interrupted `idle`,
and `error`. vibest passes each through as the session's `status`; `done` and `error` are not folded into `idle`. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` disables this native reporting too.
Live-checked on Claude Code 2.1.318 and 2.1.319; older versions have no guaranteed coverage or fallback writer.

Native statuses (Pi's and Claude's OSC 7501 reports to herdr-core) are the harness's and herdr-core's protocol, not
vibest's, and no E2E check asserts them. `pnpm e2e G7` runs a real Pi subagent through a test-only runtime plugin into
its own herdr-core (HOME, HC_SESSION, HC_SOCKET and XDG directories under the test root) and checks only that the
subagent starts there and its result arrives. The fixture is not a shipped runtime adapter.

Caller detection is the environment keys in §4. Do not forge a herdr identity in E2E. Terminal status must not inherit the coordinator exclusion used
for result reporting.

## 6. Environments

Vibest owns environment connections, not runtime plugins. `vibest environment add <name> --ssh <address>` opens an SSH
pipe, checks `server.ping` and exchanges `remote.hello`. `vibest environment ls` reports the serving UUID and the
peers it connects to, including the last reported runtimes and whether their terminals are visible here.

The optional `link` and `locate` methods and built-in `environment.connect.after` and `environment.remove.after`
hooks maintain a terminal view. An hc machine or saved herdr machine is native runtime state. If the view is
unavailable, `vibest read <id> --environment-id <uuid>` still reaches B over Vibest's own connection.

## 7. Running an agent in another environment

- On A, `vibest run --environment-id <uuid> -- <prompt>` sets `environmentId` in `session.run`. A sends `remote.run`
  with pinned repositories and the explicit or detected runtime kind. Caller terminal variables stay on A.
- B checks its own checkouts and commits, then starts the session using its own plugins and runtime. The
  `session.start.before` hook sees the executing `environmentId`; it does not delegate work to another vibestd.
  A runtime missing on B fails the run. herdr opens remote work in its `default` session.
- B owns the session, its results and its processes. A keeps links and issue membership, not a copy. Normal
  operations on B need a live connection; a queued reply to the session's origin uses B's outbox. An execution
  ending is not a reply message. See [Multiple environments](multi-environment.md).

Core follows its own runtimes (`core/src/runtime/registry.ts`). A runtime that registers or comes back online
starts one reconcile. The runtime registry follows every
committed change: a definition that appears starts its event merge and reports its status, one that is removed (its transform
disposed or its plugin unloaded) stops its merge and leaves the status table.

## 8. Order of work

1. API in `@vibest/plugin`; core on it (required members + fallbacks); harness integrations report execution events and
   OSC 7501; herdr becomes the builtin `vibest.runtime-herdr` plugin. Gates and e2e unchanged.
2. Remote herdr and the environment flow above. The earlier machine implementation was exercised on voyracloud (Linux) and macbook-pro-m1 (macOS).
3. `runtime-rex` and `runtime-tern` (parallel), each implementing the runtime contract.
