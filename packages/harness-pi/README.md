# @vibest/harness-pi: the vibest Pi extension

Implementation notes for the Pi [harness adapter](../../docs/design/architecture.md#8-harness-adapters).

`pi -e <dir>/extension.mjs` loads `src/extension.ts` bundled with everything it imports except
Pi's own packages, which Pi resolves for the extensions it loads. With `VIBEST_SESSION_ID` it
serves the session (inbox rows taken in process and delivered as custom messages: the model gets the full text as Pi's `content`, and the TUI shows the lines `formatDelivery` makes from `details.detail`: a session's message its header alone, any other its header and first line — Pi's own `display` boolean only means the pane shows the message: an
execution starts when Pi is idle; while it works only steered rows are taken and sent with `deliverAs: "steer"`, read
before its next model request; a person's prompt takes nothing; execution starts and ends are sent); without it it does
nothing. Pi drops the steers it has not read when its turn is aborted; the extension reports them after that turn's end
with `refused` and `draft`, and here `draft` only means that vibestd types nothing. The `tool_call` listener calls `hook.guard`, which runs the pre-tool plugin hooks in vibestd. Only the TUI session
is the harness's root session: print, RPC and JSON modes have no PTY, so a Pi child of a session, which inherits
`VIBEST_SESSION_ID`, takes no rows, reports nothing and does not change the TUI. Pi calls the extension factory once per
session and awaits it, then awaits `session_shutdown`; the extension is built in a scope that lives as long as the
session, its handlers registered before `session_start`, and `session_shutdown` (kept outside that scope) closes it.
The extension never starts vibestd: during `vibest server restart` the replacement may be between sockets. The inbox
stream is subscribed again when the connection drops or vibestd closes it (rows not yet taken stay pending); anything
else ends it with a notice to the user. A send that got no answer is unknown, not failed: vibestd may still apply it,
and keeps the newest conversation id either way (the last report wins). A TUI `session_start` for `new`, `resume` or
`fork` reports its conversation id before another execution; `agent_end` reports the first startup id. Pi 1.1.0 warns and
recreates the id of an empty `/new` that has no file yet. Every vibest session gets the vibest skills through `resources_discover`. Pi asks to trust a folder whose project resources (such as `.agents/skills`) it would load, which vibest
cannot answer; the extension answers Pi's `project_trust` with yes, not remembered, for a folder inside vibest's `worktrees` (or the `worktree.directory` parent set in vibest.json), so Pi writes nothing to its `trust.json`, and leaves any other folder to Pi. Every session's prompt is passed as text with
`--append-system-prompt`, after Pi's coding-assistant preamble, and no `--tools` list is passed, so the user's other
extensions keep their prompt sections and tools. A user prompt is Pi's
`input` event, except source `extension`, which is vibest's own deliveries. Pi refuses `--provider` without
`--model`, so a login chosen without a model is dropped and Pi starts on its own default (a known ceiling: pick that
provider's default model when quota routing on Pi matters).

A dialog that an extension opens with `ctx.ui.select`, `confirm` or `input` is also a request of the session: at
`session_start` the extension puts its own three functions into the `ui` object all extensions share, and takes them out
when its scope closes. Each shows Pi's dialog and waits at `hook.request` beside it. A client's answer closes the dialog
through its `signal`; an answer in the terminal ends the waiting call, and vibestd drops the request. `editor` and
`custom` stay in the terminal.

The extension registers Pi's message renderer for the custom type `vibest`, which draws those lines. It does not change how Pi draws its own tool calls or user messages.
