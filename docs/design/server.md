# Server

Implementation notes for [surfaces and protocol](architecture.md#13-surfaces-and-protocol).

## Lifecycle and replacement

A start lock is held by `flock` on
`vibestd.json` (below); a socket that answers is never unlinked; the instance (pid, start id, argv) is in Ping and
`vibestd.json`; most commands start vibestd when it is not running, the user's or an agent's, but `vibest server status`, `stop`,
`restart` and `heap-dump`, `vibest status`, `vibest skill` and `vibest config` without `set` do not; the CLI starts it with the
caller's environment minus what a session carries (`SESSION_ENV_KEYS` in `packages/schema/src/caller-env.ts`, generated
into Go as `sock.SessionEnvKeys`) and the harness markers, so vibestd never runs as an agent (`api.ServerEnv`). A
sandbox the caller runs in is a process limit, not an environment variable, and is inherited all the same. `vibest server restart` replaces it only after yes or Enter on a terminal, or with `--yes`, `vibest upgrade` without asking, while agents keep running: the old
one refuses new changes with `ServerStopping`, drains its own operations (admitted requests, deliveries, launches,
archives; `packages/core/src/runtime/drain.ts`) for up to 5 s, and leaves pending Messages in sqlite for the next one. Drain counts
vibestd operations, not agent lifetimes ([admission](#admission-while-draining)). The start lock's
file handle must stay referenced for vibestd's whole scope: Bun collects an unreferenced handle within seconds (on
Linux in about 2-3 s without a forced GC) and the lock goes with it while the process lives, so the finalizer that
closes the handle is what keeps it (`serve.test.ts` checks it under `Bun.gc`).
On Bun, `vibestd.json` is both the record and the start lock: `flock` on the file itself, so readers still read it
while it is held and a killed vibestd leaves no stale lock. It is written in place and never replaced (a new inode
would be unlocked) or unlinked (a contender may have the old inode open); release empties it. A failed `flock` is
taken as held by another process without reading errno.
A replacement never signals a vibestd that answers Ping and never removes its socket or lock; the outcome is what Ping shows afterwards.
A vibestd older than 0.0.2-beta.17 is not replaced: `vibest server restart` names 0.0.2-beta.17 as the release to install first.
A new vibestd that fails after the stop gets the command that starts the old binary again, when it is another file.
It sends one `server.stop` (the same call on every release since 0.0.2-beta.17, so in the running vibestd's
protocol), never again: only one of vibestd's own refusals, decoded, changes nothing; an accepted, lost or
undecodable reply, or none, is a hint and Ping decides. The client waits 55 s for the reply (above an older vibestd's two 20 s quiet checks and a
5 s drain, so only a wedged vibestd reaches it) and 15 s for the old one to stop answering; nothing answering is not
proof it exited, so the new vibestd waits for the lock, boundedly. With `--version` (15 s) and the new start, a
replacement ends in about two minutes whatever the other side does, not counting the wait for the yes.

Every start of vibestd (`vibest server start`, the auto-start of a CLI, the new vibestd of a replacement)
starts `libexec/vibestd` with no arguments in the background with `/` as its working directory (`StartServer` in `go/api`), appends that process's standard output and error to `vibestd.log`, and waits until it answers Ping.
vibestd (and `vibest server --foreground`) starts with the environment of the shell that started it minus the variables `go/harnessdetect` reads to detect a harness or its host (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CURSOR_CONVERSATION_ID`, `CONDUCTOR_SESSION_ID` and the like), so nothing it starts (an MCP server, a runtime server, a harness pane) believes it runs inside the session of the harness whose terminal started vibestd.
Before it builds any service, vibestd itself runs `$SHELL -lic env` (`packages/core/src/login-shell.ts`), puts the `PATH` it prints before the one it inherited and sets the result as its own, so every program it looks for or starts sees it. It is done in vibestd and not in the CLI because every start passes there, also one by an older CLI during an upgrade. It takes only `PATH`: the rest of the environment stays the starting shell's. The start waits for that shell, so it is slower by what the person's rc files take. A shell that has not ended after 8 seconds is killed with `SIGKILL` (an interactive shell ignores `SIGTERM`); vibestd then keeps the inherited `PATH` and logs a warning.
A Node.js changed later is found while vibestd runs (`packages/core/src/harness.ts`): the login shell is asked again, without vibestd's `PATH`, before a harness asked for by name is called missing, too old or not starting, and in the background after each start of an agent. vibestd's own list never waits for it. Every terminal vibestd opens gets this `PATH`, not the one of the terminal program's server.
vibestd is then adopted by launchd on macOS, and on Linux by the nearest subreaper (such as `systemd --user`) or
init, so a long-lived caller such as a Pi process never leaves it a zombie. A process is exited for vibest (`liveness`) when `kill(pid, 0)` fails or it is a
zombie (`sysctl` `KERN_PROC_PID` on macOS, `/proc/<pid>/stat` on Linux); every wait for an old vibestd or harness to
exit uses it. On Linux a zombie counts only with one thread left: while a multithreaded program such as the Go `vibest`
execs the harness from a thread other than its first, `/proc` shows the pid as a zombie for that moment, and the process
is alive.

`vibest upgrade` replaces vibestd the way `vibest server restart` does, without asking: once the new version is
installed it sends `server.stop` (exempt from the protocol check, so a newer vibest stops a vibestd of any release
since 0.0.2-beta.17), waits until the old vibestd stops answering, and starts the new one the same way. The old vibestd
never starts its successor, and nothing crosses the restart beyond what the database and the runtime already hold;
agents keep running in their terminals meanwhile. A refused Stop leaves the old vibestd serving and starts nothing.

After `vibest upgrade` installs another version and vibestd answers Ping with that version, the old process does not
offer the agent restarts itself: across a protocol change vibestd refuses it (`ProtocolRejected`). It runs the
installed binary as `<installed vibest> upgrade --restart-agents-after <pid> [--yes]` on the same terminal and exits
with its status. The child runs only the restart offer, with `--yes` deciding as for `vibest upgrade`, and passes
`<pid>` (the parent's) to `experimental.agent.restart` as `afterPid`, so a root session whose terminal the user ran it in is restarted only once
the outer command has exited. This hidden flag is a contract between versions: the old binary writes the call, the
new one reads it, so every later version keeps accepting `--restart-agents-after <pid>` and `--yes` with this meaning.
A caller
older than vibestd is told by vibestd to run `vibest server restart --agents` in a new terminal
([protocol-versioning rule 3](../../.agents/rules/protocol-versioning.md)).

### The macOS login session

On macOS a process belongs to the login it came from, and a child stays there: a vibestd started in a terminal on the
desktop is in the desktop login (`launchctl managername` prints `Aqua`), one started over ssh is not (`Background`), and so
is the one an upgrade over ssh starts, or a linked environment that connects while none runs ([U19](../features/update.md#u19-one-update-at-a-time)
keeps it from starting one while an upgrade or a restart replaces vibestd). A harness that keeps its sign-in in the login keychain can then look signed out to
vibestd while it works in the desktop's terminal. `vibest server restart` in a terminal on the desktop starts vibestd in the
desktop login. `vibest upgrade` does not do it by itself: `launchctl asuser` needs root, and a launchd job in `gui/<uid>`
would make launchd vibestd's parent, which changes how a start is awaited and rolled back, how vibestd gets its
environment and when it ends.

## Log file

`vibestd.log` in the vibest home: what is logged, how the file stays bounded and what never goes in it are in [logging.md](logging.md).

## Metrics and slow spans

vibestd runs under a tracer (`packages/server/src/observability.ts`) that records every ended span (each `Effect.fn` and `Effect.withSpan`) in the `vibest_span_duration` histogram by span name and outcome (success, failure, interrupt), and logs `slow span` with the name, trace id, milliseconds and outcome when one lasts at least 5 seconds. The log never carries span attributes or failure causes, which can hold payloads. Spans that wait by design (a harness becoming ready, a plugin hook timeout) can cross the threshold. Span ends reach the recorder through an in-memory queue, so the span's own fiber does no logging. The Bus counts every committed event by type in `vibest_bus_events` (session executions, inbox deliveries and the rest). Metrics live in memory only; when vibestd stops, the tracer's layer ends the queue, waits for the recorder to drain it, then logs one `vibestd metrics` line with every counter that recorded something and the 20 timings with the most total time.

## Server start

In `packages/server/src/serve.ts`: take the flock on `vibestd.json`, retrying while it is busy (a
vibestd whose socket closed may still run its finalizers, or another starter is mid-attempt; each attempt is a fresh
connection) and exiting once a vibestd that holds it answers. With the lock held, whatever still answers on
`vibest.sock` took none (an older vibestd or another program): its socket stays and the start fails, after three
Pings, since one can outlast its 1 s timeout on a loaded machine. Else the socket is unlinked, this vibestd opens and
migrates the database the old one left, sessions are recovered and the socket served.
The lock is taken first and released last, after the socket server has closed and removed its path, so a successor's
socket is never unlinked. The PID line is written into the locked file, and releasing the lock empties it; it is for
people to read, since a stale file's PID may belong to another process by now, and nothing signals it. An accepted
`server.stop` keeps a 200 ms grace (`STOP_REPLY_GRACE` in `packages/server/src/serve.ts`) before the server closes so its reply is written; a lost reply is still handled by
the client, which watches Ping. Each vibestd has its own plugin registry (a service, never a global), and one event bus that
Db and Runtimes depend on, so a commit is visible to whoever subscribed first. The services form one graph
(`packages/server/src/app.ts`, see [architecture §5](architecture.md#5-service-composition)): a service is built after
every node in its `deps`, and the nodes the host supplies are replacements, so vibestd and the tests compile the
same graph. The HTTP server and the TCP listener list the whole services group (`packages/server/src/services.ts`) in their
`deps`, so the socket and the HTTP port bind only after every service is built, whatever the order of the roots.

## Admission while draining

Changes are counted at the HTTP entry until they end, failed or interrupted ones too, and refused once a
`server.stop` drains (`ServerStopping`, 503), except the reports of work already handed out: an
execution's start (`hook.prompt`) and its end (`hook.executionEnd`). While it drains these are still admitted;
after the Stop is accepted they are refused too. Refused while draining, a run's first execution would never show its
pickup proof (its launch then holds the drain open) and an execution end would lose its result. An execution end is one
transaction that writes how the execution ended (completed, failed or interrupted) with its reply, without the session lock; a write that fails fails the request, so the caller sees a
failure, not a silent retry. An execution start is written once, when the hook arrives, also without the session's lock.

## Session requests

Middleware checks the caller and protocol headers of each request before its handler runs. A session's project is the one on its row; a
`vibest-project-id` that names another is refused. A user's call is about the project in `vibest-project-id`, else the one
registered for the folder in `vibest-directory`, else none. `callProject` (`packages/server/src/handlers/caller.ts`) looks
the folder up, and only when the operation asks for a project; a folder that came over TCP or from another environment is
never looked up. The integration version
and protocol a session's request carries are recorded on its row when they changed, whether or not the protocol
matches and before the protocol check, so an agent left on an old integration is known and a restart of the agents (`vibest upgrade`, `vibest server restart`) moves
it onto this one (it stops the process; when an execution was open it queues a continue input, with which Dispatch resumes the same harness session, else it asks Dispatch to reopen that harness session without input. Dispatch first starts the sessions with waiting input and then reopens the idle one only if there is room right then, and keeps no request for later; agents are stopped and reopened one by one, so a working one that is not stopped yet still holds its own place. A session starts only after a creator that is starting has its terminal, so that it opens beside its creator); the `vibest` CLI an agent runs sends no plugin version and records nothing. The harness session id (`harness_session_id`) is taken
from the session's own harness only, latest wins (a `/clear` changes it): a process of another harness under the same
session id (an old harness after a switch) changes nothing. ACCESS roles: `open` (protocol only), `session` (a
session with an inbox), `agent` (a session or the user), `owner` (the session that started the target, or the user; a
forwarded call from another environment passes the same rule for the session that made it), `user` (no session), `cli` (the
command line) and `remote` (another environment).
A session sends only to sessions it has a directed link to (`session_edge`, initialized bidirectionally with its creator
and extended with `vibest run --from/--to/--with` or `vibest session link`, never to itself); when the creator it names has ended,
vibestd hands the message to the nearest session above it that is still running, locally or back to its origin, and when none
is left the send is refused (the user reads the last reply). A [bot](../features/bot.md#bot8-a-bot-and-a-projects-conversation-write-to-each-other) also sends to a main conversation of another project without a link, and its first message makes one. It manages (interrupts, stops, archives) the sessions whose nearest
living creator it is.

A Project may have several root sessions. Opening one holds the Project's lock while it checks and records the start, so two reopens of the
same session at once cannot both pass the check that it does not already run elsewhere. The check fails open (nothing
running) when the runtime cannot be reached or cannot tell.
