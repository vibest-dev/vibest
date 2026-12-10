# Runtime Boundary

The terminal runtime (herdr and hc today) is a plugin that adds a `RuntimeDefinition` (`@vibest/plugin`) with `context.runtime.transform`; core routes by its `id` and detects the caller's terminal from its optional `caller`. This is not the Bun boundary; for that see [bun-runtime-boundary.md](bun-runtime-boundary.md).

1. Core, environment names, headers and the protocol carry no runtime-specific names: no herdr pane ids, no `HERDR_*` outside `packages/runtime-herdr`. A terminal `{machine, id}` is opaque to core.
2. Runtime data travels in no environment variable and no request header: the session row knows its runtime and terminal.
3. Core checks whether an optional runtime member exists (`h.state === undefined`), never which runtime it is. A new runtime operation is an optional member, added only when something needs it.
4. Never close a pane to restart, replace or move an agent. A restart ends only the harness process; the pane and its shell stay, and the optional `run(terminal, argv)` starts the next program in that shell once it is idle. A program `open` starts runs under the terminal's shell, so the shell stays after it: herdr types it into the pane's shell; hc passes it as argv to `terminal.run` inside the user's login shell (`$SHELL -lic '"$@"; exec "$0" -li' $SHELL <launch>`), so the shell's rc runs first, the harness runs as its child, and the login shell takes the terminal over when it exits. Nothing restarts it (owner, 2026-11-19).
5. Remote machines are supported ([machines.md](../../docs/features/machines.md)). Do not bake in "local only" without naming the ceiling in the design document of that area (see [no-comments.md](no-comments.md)).
6. The runtime is the terminal, the process and the machine: open and placement, labels, close, liveness and exit, keys and reading the screen on request, machine status and setup. Agent state comes from the harness integrations, not the runtime: readiness, execution state, waiting for a permission decision, and the conversation id.

Status: in force on `main`. `packages/core/src/agent/guard.ts` no longer hardcodes `herdr`, in-place restart uses optional `run`, and harness integrations report readiness and execution completion directly over vibestd's socket.
