# Server and protocol

A Vibest home has one server, `vibestd`. Use `vibest server` to start, stop, restart or inspect it.

## D1. Status without a server

`vibest status` when no vibestd runs prints this client and says vibestd is not running; `vibest server status` says
`"status": "stopped"` and names its socket and log file. Neither starts anything. Once vibestd runs, `vibest server status`
says `"status": "running"` and gives its pid and version as well. `vibest status` prints vibestd's own `server.ping` answer as `server` (null when it is not running) and its `experimental.environment.load` answer as `load`.

## D2. Starting the server

`vibest server start` starts vibestd in the background. A second `vibest server start` exits 0 and starts no second one: the vibest
home holds one vibestd's pid, and both commands exit 0.

vibestd finds the same programs as the person's login shell, wherever it was started from: a terminal, a command over ssh
(`ssh <host> vibest upgrade --yes`) or `vibest environment upgrade` on another computer. Each start asks the login shell
for its `PATH` once and waits for it, at most 8 seconds.

## D3. One server per home

A second vibestd started while one already runs does not take over: it says vibestd is already running, exits 0, and
the running one is untouched.

## D4. Restart when idle

`vibest server restart` with no agent working replaces vibestd: a new process answers on the same socket. It asks first;
in a shell with no terminal it refuses and stops nothing, unless `--yes` is given, which replaces vibestd and
restarts eligible agents without asking ([U23](update.md#u23-restarting-every-agent)).
A refusal of the stop itself (work still finishing) stays a refusal with `--yes`.

## D5. Protocol version

A request without the vibest protocol header, or with an old value, is refused as a protocol mismatch, and vibestd
keeps answering. `server.ping`, `server.stop`, `server.upgrade` and `hook.executionEnd` are the exceptions: they are
accepted without that header, so an older vibest can still inspect, stop or upgrade this vibestd and an older integration can still deliver a
turn's reply after an upgrade. A call from another environment (it sends `via`) is checked against this vibestd's
generation (`vibest-generation`), not the protocol header. A different generation is refused as a generation mismatch,
except for `server.ping` and for `server.upgrade`, with which a registered environment asks this one to upgrade itself
([M21](environments.md#m21-updating-b-from-a)).

## D6. Caller roles

A caller claiming an agent or a session that vibestd does not know is refused (an invalid caller, or forbidden).

## D7. Restart while agents work

`vibest server restart` replaces vibestd without losing queued messages or interrupting agents. Results and sends
still arrive: Claude, Pi and OpenCode report the end of an execution again, for up to a minute, when no vibestd takes it.
Agent restarts are a [separate choice](update.md#u23-restarting-every-agent). Restarted agents take messages once their
harness reports ready, even without terminal status. An unfinished vibestd operation blocks the restart and names itself.

## D8. Update with work in flight

`vibest upgrade` can replace vibestd during an execution. Until the agent restarts, its reply still arrives even on
the old integration ([U21](update.md#u21-a-turn-that-ends-before-the-restart-keeps-its-reply)). Only agents restarted
mid-execution receive a message to continue ([U23](update.md#u23-restarting-every-agent)). Unfinished vibestd operations
and deliveries must settle before the stop; otherwise the refusal names each blocker.

## D9. Update from the registry

`vibest upgrade` from npm's registry finds a newer published release and installs it without asking first: the person
asked for the upgrade. The running vibestd is then replaced by the new version.

## D11. Stopping is bounded

When vibestd is asked to stop (SIGTERM, SIGINT, SIGHUP on a terminal, or a stop request such as `vibest server restart`),
it exits within 10 seconds plus a short log flush even if a layer, for example a plugin teardown, never finishes
releasing. The log names each layer still releasing and for how long; a second signal during the stop exits at
once. A `vibest server restart` of such a vibestd still brings the new one up: the start and readiness waits are longer
than the deadline.

## D12. Log file

vibestd writes `vibestd.log` in the vibest home itself, one logfmt line per entry, and a foreground vibestd prints that path. The file stays bounded while vibestd runs: a vibestd that starts over a log larger than 10 MiB leaves at most the last 5 MiB, from a line boundary, later lines follow that tail, and it trims the same way before the first lines it writes after each hour; no line vibestd writes is lost or cut by a trim. A normal response below 400 is not a line in the log. A normal response of 400 or more is `Sent HTTP response` (method, url and status), with no cause. A failed exit is a different line: its cause, not that response line. A typed endpoint failure of 500 or more also logs `request failed` with the endpoint (503 as a warning). A disconnected environment's 503, a response that will not encode, and a framework defect are logged on their own, not as that endpoint line. None of these lines is the text of a message, a prompt or a terminal.

## D13. Stopping the server

`vibest server stop` stops vibestd the way a restart does, without starting another: agents keep running in their
terminals and queued messages stay for the next vibestd. It may refuse while vibestd's own work is still finishing, and
names it. With no vibestd running it says so and exits 0. An agent runs it as the user does.

## D14. Request counts

`vibest doctor --verbose` shows the requests vibestd answered since it started, most frequent first, each as a count with its method, route as the API declares it (`/api/session/:sessionId`; a path no route matches counts as `(unmatched)`) and status.

## D15. Memory does not grow with use

vibestd's memory does not grow with use. After a full collection, with a root session and sessions started, sent
messages and archived cycle after cycle, from the second cycle on its live objects, its JavaScript heap and its memory
outside that heap stay level. Memory outside the heap is the footprint less the heap's capacity, read once the allocator
has returned the pages the collection freed: a full collection every half second until two footprints agree within
256 KiB. Read at once after the collection, the footprint still holds up to about 12 MB of freed pages, depending on when
the collector last ran. Its
footprint after a full collection and as read without one is measured and reported, not held to a fixed figure. The footprint is the memory vibestd itself dirtied: on macOS the physical
footprint the kernel reports; on Linux anonymous and shared memory less pages already freed to the kernel (Pss_Anon +
Pss_Shmem − LazyFree), which leaves out the pages of the executable file that RSS counts. `bun e2e/src/memory/main.ts` measures the same thing at larger scale, with MCP
calls, automation runs and event stream subscribers, and prints each phase's footprint, heap and object count.

## D16. Heap snapshot

`vibest server heap-dump [file]` has the running vibestd write its JavaScript heap snapshot in V8's format (Chrome
DevTools opens it: Memory, Load) and prints the file's absolute path. Without a file it goes to
`heap/vibestd-<UTC time>.heapsnapshot` in the vibest home, a real folder (not a symbolic link, which is refused) set to
mode `0700` on every dump; a relative file is taken from the caller's directory. The file is owner-only (`0600`). A file
that already exists is refused (`HeapSnapshotExists`, never overwritten), and a folder that is missing or cannot be
written is refused with the path and its cause (`HeapSnapshotUnwritable`); nothing of the snapshot goes to the log. The
user or an agent runs it, on this machine only. The help says the file holds secrets, that nothing deletes the
files, and not to run it while agents work: vibestd answers nothing while it writes (seconds, and over a gigabyte of
extra memory), so tool calls are refused, a turn can be marked lost and a delivery can fail meanwhile.

## D17. Stated output and large answers

Every command's `--help` states its output: for JSON, the complete TypeScript type of what it prints on success, with
field comments from the contract, and the error tags of its own operation; otherwise what it prints instead (plain
text, a script, nothing). The type is generated from the contract, and CodeMode declares the same type for
`tools.vibest.<operation>`.

A request with `prefer: return=minimal` whose JSON answer is over 20 KiB gets `{ truncated: true, outputFile, byteCount, outputType, itemCount? }` in its place: the absolute path
of a file holding the whole answer, its size, the TypeScript type of what it holds and, for a list, how many items it
holds. The CLI sends it only from an agent session (`VIBEST_SESSION_ID` set) on a command that prints a server answer;
a person running a command always gets the whole answer. This is a buffered JSON 200 only: an event stream, an empty
answer, an error and a smaller JSON answer stay as they are. It holds on the Unix socket and the TCP listener, and for
a call routed with `--environment <environment>`: the caller projects declared views, leaving session IDs and ordinary
text alone, then writes the file locally (`prefer` is not forwarded). An unknown UUID is `404 EnvironmentNotFound`.
A generation mismatch detected here is `EnvironmentIncompatible`; a peer that refuses the protocol answers
`409 ProtocolRejected`. A session's file goes to its own folder in the
project scratchpad (`<scratchpad>/<sessionId>/`); another client that asks without a session gets its file in
`~/.vibest/tool-output`. The file is named by
the hash of its content, so asking again for the same answer reuses it, and it is kept 7 days; an agent's file has its
secrets redacted, as its answers do. `--full` prints the whole answer on stdout instead. `vibest ls` and `vibest issue get` read that file
themselves and print the sessions short ([S5](sessions.md#s5-reading-sessions)); only when that is still over 20 KiB do they name the file. Other clients of the HTTP API
(herdr-app) send no `prefer` and always get the whole answer.

## D18. Web UI sign-in

`vibest web` (the `web.open` operation) opens vibestd's web UI at Home, where every project is listed, in the
default browser (`open` on macOS, `xdg-open` on Linux) and prints its link,
`http://127.0.0.1:<port>/auth/enter?code=…&next=…`; `--no-open` only prints it. The link signs the browser in as
the person. Agent sessions may ask for it too: the project scope is not a boundary against processes of the same
user, which can already read the bearer token, so an agent may open the UI for the person. The code is good for one
sign-in within 60 seconds, and only a plain `GET` navigation spends it (`Sec-Fetch-Site` absent, `none` or
`same-origin`); `HEAD`, another method or a cross-site request is refused and leaves the code valid. The sign-in makes
the browser a [device](device.md), sets the cookie `vibest_web_<port>` (HttpOnly, SameSite=Strict, `Path=/`, 30 days
from the last use) and redirects to `next` (a path that starts with `/`, not `//` or `/api`; anything else goes to
`/`); the bearer token never reaches the browser. A browser that is signed in already stays the same device. The cookie is
named after the listener's port because browsers do not keep cookies apart by port: two vibestd homes on one machine each
keep their own sign-in. The browser also sends it to any other server on `127.0.0.1`; that is accepted, because a local
process of the same user can already read the bearer token, so the cookie gives it nothing more. At the address Tailscale
serves the cookie is `vibest_web_<https port>` and also `Secure`.

The web UI is served at the root, as OpenCode does: `/api/*` and `/openapi.json` stay the API (an unknown `/api` path
is 404, never the page; `/openapi.json` is the schema, admitted like any API call). With that cookie and `Host: 127.0.0.1:<port>` or the address Tailscale serves, every other `GET` serves the page (hashed
assets under `/assets/` cached as immutable, every other path the `no-cache` page shell), and the page's own `/api` calls are the user, as a bearer
call is, when they also send `vibest-protocol`, `Sec-Fetch-Site: same-origin` and no foreign `Origin`. A wrong
`Host` or `Origin` is 403, a page without the cookie 401. Every page answer, refusals included, carries
`Content-Security-Policy: default-src 'self'` (with inline styles, `data:` images and no framing),
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
