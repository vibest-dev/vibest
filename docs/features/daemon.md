# Daemon and protocol

vibestd is the one daemon behind every vibest command in a vibest home. Each capability below says what it is and when
it counts as working.

## D1. Status without a daemon

`vibest status` when no vibestd runs prints this client and says vibestd is not running. It starts nothing.

## D2. Starting the daemon

`vibest daemon` starts vibestd in the background. A second `vibest daemon` exits 0 and starts no second one: the vibest
home holds one daemon's pid, and both commands exit 0.

## D3. One daemon per home

`vibest daemon --foreground` while one already runs does not take over: it says vibestd is already running, exits 0, and
the running daemon is untouched.

## D4. Restart when idle

`vibest daemon restart` with no agent working replaces vibestd: a new process answers on the same socket.

## D5. Protocol version

A request without the vibest protocol header, or with an old value, is refused as a protocol mismatch, and the daemon
keeps answering.

## D6. Caller roles

A caller claiming an agent or a session that vibestd does not know is refused (an invalid caller, or forbidden).

## D7. Restart while agents work

`vibest daemon restart` while agents work replaces vibestd. The agents keep running, queued messages are kept, and
results and sends still arrive after the restart; agents on an old integration can be restarted in place, and each
shows idle once its harness reports ready again, whether or not its terminal reports a status. A daemon
operation that has not finished refuses the restart and names itself.

## D8. Update with work in flight

`vibest update` while an agent is mid-execution hands vibestd over without cutting the execution off: the agent's execution keeps
running and its reply arrives, and an agent on an old integration is restarted in place and continues its execution. The
handoff waits for unfinished daemon operations and deliveries; if they do not settle, it refuses and names each
blocker.

## D9. Update from the registry

`vibest update` from npm's registry finds a newer published release, asks before installing it, and after the
confirmation the running vibestd is replaced by the new version.

## D11. Stopping is bounded

When vibestd is asked to stop (SIGTERM, SIGINT, SIGHUP on a terminal, or a stop request such as `vibest daemon restart`),
it exits within 10 seconds plus a short log flush even if a layer, for example a plugin teardown, never finishes
releasing. The log names each layer still releasing and for how long; a second signal during the stop exits at
once. A `vibest daemon restart` of such a vibestd still brings the new one up: the start and readiness waits are longer
than the deadline.

## D12. Log file

vibestd writes `vibestd.log` in the vibest home itself, one logfmt line per entry, and `vibest daemon --foreground` prints that path. The file stays bounded while vibestd runs: a vibestd that starts over a log larger than 10 MiB leaves at most the last 5 MiB, from a line boundary, later lines follow that tail, and it trims the same way every hour. A request vibestd answers is not a line in the log; neither is the text of a message, a prompt or a terminal.

## D13. Request counts

`vibest doctor` shows the requests vibestd answered since it started, most frequent first, each as a count with its method, route (ids shown as `:id`) and status.
