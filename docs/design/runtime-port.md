# Runtime plugins and machines

The agent runtime is where Agents' terminals live: herdr, rex and tern today, other products later. vibest owns the
flow (who runs, where, what came back); a runtime owns the terminals of its own machine. The API is
[`packages/plugin/src/effect/runtime.ts`](../../packages/plugin/src/effect/runtime.ts); `packages/runtime-herdr` is a runtime plugin
built on it. This replaces the herdr-shaped `RuntimeClient` (architecture §10) and answers open
question 3 (§12, §17).

## 1. Principles

1. **Simple, clear, extensible.** One interface, `RuntimeDefinition`: seven required members, the rest optional. The API
   ships with vibest and has no version of its own: additions are optional members; a breaking change ships in a
   vibest release and plugins update with it. Core checks whether an optional
   member exists, never which runtime it is. One error type with a `code`.
2. **Runtimes are plugins, several at once.** A runtime plugin adds a `RuntimeDefinition` with an `id`
   (`context.runtime.transform((editor) => editor.add(definition))`, beside `context.session.hook`); another plugin may
   `update` or `remove` it the same way, and removing the plugin restores what it changed. It is a provider core calls, not a hook listener. herdr, rex and tern ship as builtin
   runtime plugins; a new product is a new plugin, never a core change.
3. **Machines are vibest's, terminals are the runtime's.** Every machine runs its own vibestd, and vibestds reach
   each other over vibest's own ssh pipe (§6). A runtime manages only the terminals of its own machine; the
   connection to its product (socket, server) is the plugin's, opened and re-opened in its own scope.
4. **Connections go outward only.** vibestd calls runtimes; nothing on a machine calls back.
5. **The truth about an execution comes from vibest's harness integration**, not from the runtime.

## 2. Terms

| vibest                                                      | herdr            | rex                     | tern           |
| ----------------------------------------------------------- | ---------------- | ----------------------- | -------------- |
| runtime on a machine                                        | session (socket) | server (`/api/control`) | session daemon |
| Project's terminals kept together (the runtime decides how) | workspace        | session                 | session        |
| **Terminal** `{ id }`                                       | pane             | block                   | block          |

A runtime manages only the terminals of the machine its vibestd runs on, so no member takes a machine. An Agent row
stores `runtime { kind, address }` (JSON, no DDL), the address being the terminal id with machine `local`; equal
terminals encode to equal JSON.

## 3. The interface

Required: `id`, `status()`, `events` (exited, state, reset, and seen from a runtime with `seen`: core reads a
runtime only when one arrives, and once at start and on a reset), and on terminals `open`, `send`, `read`, `process`, `close`. `open`'s input
beside the placement (`project`, `cwd`, `argv`, `env`, `label`) carries `near` (beside that terminal when possible),
`split` (a split beside `near` instead of a tab of its own, `vibest run --share`), `focus` (the user is waiting to
see it), `target` (where the caller sits in this runtime, the value its own `caller.target` gave; herdr: the
caller's herdr session or socket) and `remote` (another machine's vibestd started the agent, `remote.sessionSync`; herdr then opens it in its default
session `default` and ignores `near`); each is the runtime's to honor as it can.

`name` is optional: the word a place uses for this runtime. A place reads `<name> <address>`, or `<name> (not placed)` when the address is empty, and a remote address keeps its `@machine`. With no `name`, the place uses `id`. herdr leaves `name` unset, so a place says `herdr`. herdr-core sets `herdr-core` and keeps id `hc` (`--runtime hc`, and the id stored on a row, do not change).

| Optional                    | herdr                                                                                                                          | rex                        | tern                   | Core's fallback when absent              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ---------------------- | ---------------------------------------- |
| `state(terminal)`           | detected                                                                                                                       | OSC 7501 the program wrote | OSC 7501 (window side) | harness integration only                 |
| `session(terminal)`         | the agent record's conversation id                                                                                             | —                          | —                      | the harness's reports only               |
| `events` (required)         | `events.subscribe`                                                                                                             | `session.attach_all`       | `tern events`          | none: required                           |
| `present(terminal, info)`   | `pane.report_metadata`                                                                                                         | block/window labels        | `rename`               | the `label` given to `open`              |
| `seen`, `see`               | —                                                                                                                              | —                          | —                      | never `done` in Watch                    |
| `attach(target, terminal?)` | `herdr session attach <session>` (the caller's session, else the terminal's); hc: `env HC_SOCKET=<socket> hc attach <address>` | — (Rex.app)                | `tern`                 | none                                     |
| `link()`                    | `{session, version}`: `default`, where remote agents open; `ping` on its socket                                                | —                          | —                      | other machines cannot show its terminals |
| `locate(remote, sessions)`  | the saved herdr machine for each B terminal's session; `<B terminal>@<label>`                                                  | —                          | —                      | remote rows: "cannot be shown here"      |
| `doctor(harnesses)`         | herdr version; each harness's state hook (`herdr integration status`), fix `herdr integration install <harness>`               | what rex needs             | what tern needs        | `vibest doctor` shows `status` only      |

How the required members map: herdr `tab.create` (env) + `pane.send_text`, `pane.send_*`, `pane.read`,
`pane.process_info`, `pane.close`; rex `session.new_split` (`command`, env via `/usr/bin/env K=V`), `block.event`,
`terminal.format`, `terminal.process`, `block.close`; tern `split|new tab -- argv` (env via `/usr/bin/env`), `send`,
`capture`, `process --json`, `close`.

`link()` and `locate(remote, sessions)` let one machine show another's terminals (hc implements both:
[runtime-herdr-core.md](runtime-herdr-core.md), [multi-machine.md](multi-machine.md#terminals-on-other-machines)):
`link` is what the same runtime elsewhere needs to reach this machine's terminals, sent in `Remote.Hello`; `locate`
gets the remote (`{ id: its name, target: its ssh target, link: what it reported }`) and each session id with the terminal id that machine reported for it, and answers `missing` when the runtime has no
machine with the link's id, else the local terminal ids of those sessions,
`as` (its name for the machine) and a `note` when it cannot show them. It is read-only and runs inside `vibest ls`.

herdr behaviour the in-memory fake (`packages/cli/test/fake-runtime.ts`) models: an agent's record outlives its
process, so `session` still answers after the harness exited while `state` answers `not_found`; a pane id handed out
again is a new pane, not the agent that died in it; a resume moves the named agent to the new terminal; closing the
last pane closes its workspace, and a main checkout's workspace takes its linked worktrees' workspaces with it.

`RuntimeError.code`: `not_found`, `busy`, `unreachable` (transient, retried), `incompatible` (needs the user),
`failed` (anything else). `events` carries at least `exited` for each terminal whose program ended or that closed, and
`reset` when the runtime lost track; core then reads each of its terminals once. `events` emits `reset` as its first element once its subscription is acquired (build it with `Runtime.eventsFrom` over a PubSub), so core reads state after the subscription exists; when `events` fails, core logs it and subscribes again with a capped exponential backoff that starts over after each `reset`. `state` answers `not_found` when it
names no agent in that terminal, which core reads as absent. `run(terminal, argv)` runs a command in an existing
terminal once its program ended and its shell is back, the counterpart of `open`; without it there is no restart in
place, and `vibest update` leaves that terminal's agent for the user to restart. `present` gets
the keys `agent`, `harness`, `title`, `definition` and `session` for the terminal and `project` and `live` for the
project's workspace; any other key is the caller's own, and a runtime shows only the keys it knows.

Every runtime plugin passes the shared contract suite (`@vibest/plugin/testing` `runtimeContract`) against a real
local instance: the required members, then each optional one present. It is framework-free and fails with
`ContractFailure` naming the member and why, so a test file or a CLI check can drive it. `attach` is
checked as a member only, never run. The suite types into the shell `open` started, so a read proves the program ran
rather than its own echoed command; it follows `events` from the start, so a program that ends on its own is seen
without a `close`, and `process` on it reports `running: false`, then `not_found` once the terminal is gone.

## 4. Choosing a runtime

Several runtimes run at once, on any machine; core routes every call by the Agent's own runtime `id`. Each runtime
product keeps one instance per machine (one herdr session `vibest`, one rex server, one tern daemon).

- A runtime definition may carry a `caller` (`RuntimeCaller`): the environment variables its terminal sets, and how to
  read the terminal (and optionally a machine target) from those values. Definitions declare no priority;
  registration order decides. Without `--runtime`, vibest uses the runtime of the terminal it was started in. When a
  terminal carries both herdr-core and herdr variables (they are inherited), hc wins because the builtin
  vibest.runtime-herdr-core registers before vibest.runtime-herdr. The CLI and core name no runtime id or variable for detection:
  vibestd reads the callers of the registered definitions (`Runtimes.callers`), so another runtime plugin needs no
  change to be detected. The CLI sends its environment to vibestd, which keeps only the keys some definition's caller
  declared and asks that definition for the machine target. `--session` is an opaque runtime session name.
  Every declared variable set and non-empty means vibest is inside that runtime. One match: that runtime. Several: the
  first registered wins. Builtins come first (herdr-core before herdr), then the plugins directory, then vibest.json
  in the order written. No process tree, tty match, ancestor walk, or detection RPC, and no fallback to herdr or to
  whichever runtime is the only one online. Whenever the registered definitions change, vibestd drops every caller
  variable they declare from its own environment (the platform's `HostEnv.drop`), so a process it starts does not
  inherit a runtime's variables. A plugin cannot read its own caller variables inside vibestd, because those are
  removed; it connects through another variable, as hc uses `HC_SOCKET` rather than `HC_TERMINAL_SOCKET`.
- The entry session (`vibest`) starts in that terminal. `vibest --runtime <id>` overrides the detection and, when this
  terminal is not that runtime's, opens one there. None detected and no `--runtime`: vibestd refuses, saying to pass
  `--runtime`. The CLI then tries `defaultRuntime` from vibest.json (written by `vibest onboard` or by the
  plain-terminal onboarding), and on an interactive terminal without one it offers the runtimes found (or, with none,
  to install herdr-core after a `[y/N]`) and asks vibestd again with that `--runtime`. So the order is `--runtime`,
  the caller's terminal, `defaultRuntime`, the interactive choice. The prompts and the install run in the CLI only;
  vibestd never asks or installs. A terminal vibestd opened is marked `--in-parent` and already names `--runtime`; that name wins over
  another runtime's variables the shell inherited.
- A subagent (`vibest run`) takes `--runtime <id>` on `session.run`. Without it, it runs in its parent's runtime. With
  `--share` and no `--runtime`, it runs in the shared session's runtime on its machine instead: it shares that session's
  worktree and splits a pane off it, so the default choice must not replace the shared session's. An explicit `--runtime` is kept,
  and a shared session on another runtime or machine is still refused. The parent lookup includes the entry session, because
  `getSession` leaves the live entry row out. If the runtime that was chosen is not online, the start fails with the
  runtime's reason. No other fallback. A user plugin on `session.start.before` may still return a `runtime`. A runtime
  already set stands.
- vibest.json's `runtime` key is not a choice. The first time vibestd reads a file that still has it, it warns once
  and ignores the key, pointing at `--runtime` and `defaultRuntime`.
- Core checks after the chain: the chosen runtime online on that machine, else refuses with the reason. vibest never
  installs a runtime; only the CLI's onboarding does, after the user answers y.

## 5. Agent state, one direction

- The harness integration (the plugin vibest loads into each CLI agent) writes only OSC 7501 status to its tty. It sends
  each execution start (the user's prompt) and execution end (the result) to vibestd as the harness's raw event: RPC `Prompt` and
  `ExecutionEnd` on vibest.sock (2 s per try, one retry 300 ms later, long enough for a replaced vibestd to listen again;
  only when the connection could not be made at all, since a request that may have been sent may have been handled,
  and a second execution end would be delivered twice), or the HTTP hook routes (Claude). vibestd keeps them in memory
  (no file) and checks the session: the execution end becomes its `execution.end` event and result row.
- Core follows each Agent with `events` and `state` when present; it never polls `process`. When an execution ends (state
  idle after working, or the process exited), core takes the reported execution end and delivers the result. An execution end
  vibestd had not written when it stopped is lost; reconciliation records that execution lost.
- One state read for every harness: a session's state is the runtime's (`state`) when the runtime knows it, else the
  `status` the harness's reports wrote (`working` at an execution start or activity, `idle` at its end). Readiness, the
  pickup check after typing, reconciliation and interrupt all read it the same way (`Runtimes.sessionState`), so a
  runtime with no status for a harness (herdr-core) needs no harness-specific branch: a typed message is accepted by
  the harness's report of it, never by the runtime not knowing.
- First input in the launch: a harness definition's `promptArgs` are the arguments after which the first message always comes last. `Harness.harnessArgv` (`@vibest/plugin`) is the only
  place that joins a definition's arguments and a message: always `[binary, ...launchArgs, ...promptArgs, message]`,
  so no option that takes several values can swallow the message. `open` and `run` receive `launch: { harness, argv, prompt?, system?, env }` instead of a wrapped argv: `argv` is that harness argv with the message text last (when `env` has `VIBEST_CLI`, it is run as `sh -c 'PATH=${VIBEST_CLI%/*}:$PATH exec "$@"' sh <harness argv>`, so whichever way a runtime starts it, after any login shell, the harness finds the vibest that started it first on `PATH`), `prompt` is the first message, `system` is the system prompt text. The system prompt file a harness reads is written when the launch is built, so `argv` can be run as it is. A runtime that types a line calls `launchLine(launch)` (`@vibest/plugin`, re-exported from core), which writes `first-input.md` and returns `env VIBEST_PROCESS=<n> <identity pairs> sh -c 'm=$(cat -- "$0") || exit 1; exec "$@" "$m"' <first-input.md> <binary> <args...> <promptArgs...>`: run through sh, that line yields exactly `launch.argv`. A runtime that types into a shell calls `typedLine(launch)` instead: it writes that line to `launch.sh` beside `first-input.md` and returns the short line `sh <launch.sh>`, because a tty in canonical mode, before the shell has entered its line editor, keeps only the first 1024 bytes of a line and drops the rest with the newline (a Claude launch with its `--allowedTools` is longer). A runtime that can exec an argv may use `launch.argv` directly; herdr-core runs the `launchLine` argv in the user's login shell through `terminal.run` for a new terminal ([runtime-herdr-core.md](runtime-herdr-core.md#terminals)), so the `PATH` pin runs after the login rc, and types `typedLine` only for `run`. Every start goes through one function
  (`Launcher.launching`): it builds the argv and, for a first input, opens the execution and hands the message to it
  after the process is recorded and before it starts, so a report the harness sends at once finds it. If that start fails (the terminal does not open, or the in-place start fails), the execution it opened is closed
  `not_started` unless the harness already ended it, so a later message resumes the session again. vibestd then
  waits for the harness's report to accept it, answering the definition's startup dialogs meanwhile; no report within
  the ready timeout ends it `not_started`. Every harness has one: Claude, Pi and Cursor take `--` (Claude's
  `--allowedTools` would otherwise swallow the message), agy `--prompt-interactive`. A start never waits for a ready
  report first, and messages to a running process keep their own delivery (typed or pulled). When `vibest update`
  stops a process on an outdated integration, it queues the continue notice as an input; Dispatch resumes the same
  harness session with it as the launch's first message, and the process continues the interrupted work. The entry session's first input (`ENTRY_FIRST_INPUT` in `session/entry.ts`, given to a harness that takes
  the system prompt in a prompt) is in its launch argv the same way: `startEntry` opens its execution with the
  process, and `entryCommand` builds the line with `Harness.harnessArgv`.
- Every start names its process: every launch line is `env VIBEST_PROCESS=<n> <identity pairs> <command>`
  (`Launch.launchLine`), in a new terminal or typed into one it reuses (a resume into the terminal its exited harness left), entry
  sessions included. A plugin that keeps state per process (agy's root conversation) needs no special case.
- Ready for input: the harness definition's `ready` says whose signal counts: `integration`, the plugin's ready report;
  `runtime`, the ready report or the runtime showing the terminal idle (a terminal blocked on a dialog is not ready; the definition's `startup` step answers the dialogs it knows). A process that exits before its execution ends
  loses the execution, as today. A first start stops waiting for its pickup when its harness is gone:
  after subscribing to terminal exits it asks the runtime whether the terminal still runs the session's current
  process, on every poll and on each exit of that terminal. Only the shell counts as gone once the start was
  confirmed (the harness reported ready or the runtime was seen running it); before that it means a typed command has
  not started yet. A stale exit of the harness a resume in the same terminal replaced does not count either. The wait then signals
  the exit with the process bound, so it is recorded
  once the start releases the session lock instead of after the ready timeout. When a harness exits with an execution it never started working on, the exit notice to
  its creator says so and carries the last 10 lines of its terminal.
- Empty input box before typing: when a harness definition gives `clearKeys`, vibestd sends them right before it types
  a message (a first task, delivered messages, a retype), whatever the box holds: a draft the user left there is
  cleared, as is a cancelled prompt the harness drew back after an interrupt (Cursor does when the interrupt lands
  before it starts working). A harness that cannot take messages any other way trades the user's unsent draft for
  messages that always arrive. Cursor's `clearKeys` is `ctrl+u`.

### Terminal status ownership

One terminal has one status writer: a harness with native OSC 7501 support owns its reports.
Pi added native reporting in 1.1.0 (upstream #10607, commit `503c60552`): working for runs/compaction, blocked for
dialogs/login, done on success, error on failure, idle at startup/abort. Its renderer owns permission/question/auth
kinds and restores the prior state when a dialog closes. Vibest writes no Pi status and leaves its supported
`PI_PROGRAM_STATUS=0|1` override alone. Older Pis have no fallback status writer.
Pi UI widget kinds describe how a prompt is drawn, not why it blocks, so vibest never maps them to permission,
question or auth; an unknown blocked reason would omit kind, and native reports are left unchanged.

Cursor writes no terminal status. Its hooks run detached from the terminal (no `/dev/tty`), so its plugin reports to
vibestd over RPC instead: `sessionStart` is `Session.Ready` (a starting Cursor takes its first message in its launch argv), `afterAgentThought` and `postToolUse` (and `beforeSubmitPrompt` when the user or project
also hooks it) are an execution start, which vibestd shows as working, and `afterAgentResponse` is the execution end, shown as
idle. Cursor 2026.11.13 does not run a `--plugin-dir` plugin's `stop` hook, and runs its `beforeSubmitPrompt` hook only
when user or project hooks also have one. It reports no permission/question/auth waits, so vibestd never shows it
blocked on herdr-core. What follows from that on herdr-core, which has no state of its own for Cursor:

- An execution Cursor ends without a response (an error, Ctrl+C) stays open until the next response or
  `vibest interrupt`; on herdr the runtime's idle makes it `lost` after 10 s.
- A prompt a person typed in a Cursor pane opens an execution at its first thought or tool report (a report with no
  prompt text, `userPrompt` giving `{ text: "" }`, opens an execution with no input when none is open, on any runtime),
  so a message sent meanwhile waits for that execution's end, which the next response closes. A message sent in the
  short gap between the submit and that first report is still typed into the pane while Cursor works on the prompt; a prompt the person stopped with Ctrl+C gives no end, so the message waits
  until the next response or `vibest interrupt`. A report that does not reach vibestd fails the hook and appends its error to `vibestd.log`.

Antigravity (`agy`) loads vibest's plugin from `~/.vibest/harnesses/agy`, registered once in
`~/.gemini/config/plugins.json` by `vibest harness setup agy` with the user's consent (agy has no launch flag that loads
a plugin's hooks, and an `--add-dir` folder reorders agy's workspace); `~/.vibest/harnesses` is a versionless link
vibestd points at the install's `harnesses`, so an update does not break the entry. The folder's `vibest/` holds `plugin.json`, `hooks.json`, `hook.sh` and the builtin skills. Its hooks run
`hook.sh` with the plugin root as working directory: `SessionStart` (agy runs it after the first input, with the
`conversationId`) and `PreInvocation` (before each model call) post to `POST /api/hook/agy/prompt` on `$VIBEST_HOME/vibest.sock`, which records
the conversation and opens or accepts the execution as working; `Stop` posts to `POST /api/hook/agy/execution-end`, the
execution end, `failed` when agy names an `error`, with no reply text (agy's `Stop` carries none; `vibest peek` shows the
answer). Hooks carry no marker for agy's own subagents, which run their own conversations in the same process: `hook.sh`
forwards `prompt` and `stop` only for the first conversation the process reports (kept in
`$TMPDIR/vibest-agy-<session>-<process>`). agy fires no `Stop` when the person presses Esc; on herdr the execution then
becomes `lost` after 10 s of idle, on herdr-core it stays open until the next `Stop` or `vibest interrupt`. vibest writes
nothing to the terminal for agy and sets no `--settings`: classic herdr detects agy's state from its screen (it finds agy by
process name: vibest types every command line), and on herdr-core the session's state is the one its hooks
last reported. The added folder shows in agy's workspace list and the agent can read it, as Claude's `--plugin-dir`
files. `PreToolUse` posts to `POST /api/hook/agy/guard`; the definition's `guardCall` turns agy's tool call
into the guard's shape (`run_command` as `Bash`, `read_file` as `Read`, `write_file` as `Write`, `edit_file` as `Edit`,
and the older names agy documents), and `deny` stops the call (agy shows the reason only in the expanded tool row). A
failed post answers `deny` from `hook.sh` with the reason `vibest harness hook` gave, but the guard is fail-open where agy is: a hook agy cannot start, or one
that passes its 30 s timeout, is skipped and the tool runs; and sessions run with `--dangerously-skip-permissions`, so
nothing else asks first. agy's `clearKeys` are `ctrl+e` and then `ctrl+u` 40 times: `ctrl+u` empties the line before the
cursor and, at a line's start, joins it to the line above, so this empties a box of up to 20 lines whose cursor is on its
last line (a long paste is one `[Pasted text]` line); Esc and Ctrl+C leave agy's box as it is.

Claude Code owns its OSC 7501 output; vibest adds no second writer. Claude negotiates support with the terminal
and reports native `working`, `blocked` (including permission/question/auth kinds), `done`, interrupted `idle`,
and `error`. Successful `done` is intentionally not normalized to `idle`: both are non-working; herdr-app uses
the distinction for its unseen mark. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` disables this native reporting too.
Live-checked on Claude Code 2.1.318 and 2.1.319; older versions have no guaranteed coverage or fallback writer.

Native statuses (Pi's and Claude's OSC 7501 reports to herdr-core) are the harness's and herdr-core's protocol, not
vibest's, and no E2E check asserts them. `pnpm e2e G7` runs a real Pi subagent through a test-only runtime plugin into
its own herdr-core (HOME, HC_SESSION, HC_SOCKET and XDG directories under the test root) and checks only that the
subagent starts there and its result arrives. The fixture is not a shipped runtime adapter.

Caller detection is the environment keys in §4. Do not forge a herdr identity in E2E. Still open: remove Cursor's
coordinator exclusion from terminal status reporting; terminal status must not inherit the coordinator exclusion used
for result reporting.

## 6. Machines

A runtime manages only the terminals of the machine its vibestd runs on. Machines belong to vibest, not to runtimes:
every machine runs its own vibestd, and machine A reaches machine B's vibestd over vibest's own ssh pipe
([multi-machine.md](multi-machine.md)). So no member takes a machine, a `Terminal` is only its id, `reset` names no
machine, and vibest never installs, prepares or reaches another machine through a runtime.

- `vibest machine add <name> <ssh target>`, `vibest machine ls` and `vibest machine rm <name>` (user only) are core's:
  `add` runs `Ping` and `Remote.Hello` over `ssh <target> … vibest connect` and stores the machine row. Which runtimes
  and harnesses B has is B's own `vibest.json`; nothing is copied there.
- `status()` is the runtime on this machine. `vibest machine ls` shows B's runtimes from B's last `Remote.Hello`, which
  B's vibestd read from its own runtimes.
- A runtime takes part in other machines only as an optional view of B's terminals from A: `link()` (what the same
  runtime on A needs to reach B's terminals, sent in `Remote.Hello`), `locate(remote, sessions)` (§3), and the machine hooks
  `connect` and `remove`, with which a runtime plugin keeps its own record of B (an hc machine, a saved herdr
  machine) in step with vibest's machine list. Without them B's rows read "cannot be shown here", and
  `vibest peek <id>` reads B's terminal through B's vibestd.

## 7. Running an Agent on another machine

- `vibest run --machine <name>` (a session, the entry session included) writes the session on A with B as its
  machine, then pushes `remote.sessionSync` to B's vibestd: the same session id, the project's repository identity, its
  `HEAD`, and a runtime kind: `--runtime`, else the runtime of the caller's terminal, else that of A's entry session.
  The caller's environment is not sent; it names a terminal on A.
- B creates a replica with that id and starts it as a local start in its own runtime of that kind (`NoRuntime` when it
  has none), with its own `session.start.before` hooks. B finds its checkout of the project by repository identity,
  needs the `HEAD` commit there ("push first"), and makes the worktree as for a local agent; work comes back by the
  agent pushing its branch. herdr opens an agent another machine started in its default session `default` (`open`'s
  `remote`). A refusal from B is recorded on A as the first input failing.
- B reports the agent's results to A's session through B's outbox; `vibest result|send|interrupt|stop|peek <id>` are
  forwarded to B by the session id, which A knows runs there. A call to a machine that is not connected fails at once;
  nothing is queued.
- `session.start.before` on A lists only this machine in `machines[]`, with its runtimes and their `status()`; a hook
  that returns another `machine` does not move the start there. Core checks after the chain that the chosen runtime is
  online here, else refuses with the runtime's reason.

Out of scope now: Agents on another machine starting their own subagents there, load balancing.

Core follows only its own runtimes (`core/runtimes.ts`): a runtime that registers or comes back publishes one
`runtime.reset`, and a terminal a runtime hands back is stored with machine `local`. The runtime registry follows every
committed change: a definition that appears starts its event merge and a reset, one that is removed (its transform
disposed or its plugin unloaded) stops its merge.

## 8. Order of work

1. API in `@vibest/plugin`; core on it (required members + fallbacks); harness integrations report execution events and
   OSC 7501; herdr becomes the builtin `vibest.runtime-herdr` plugin. Gates and e2e unchanged.
2. `vibest machine`, remote herdr, the machine flow above; proven on voyracloud (Linux) and macbook-pro-m1 (macOS).
3. `runtime-rex` and `runtime-tern` (parallel), each passing the contract suite.
