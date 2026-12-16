# @vibest/harness-pi: the vibest Pi extension

Implementation notes for the Pi [harness adapter](../../docs/design/architecture.md#8-harness-adapters).

`pi -e <dir>/extension.mjs` loads `src/extension.ts` bundled with everything it imports except
Pi's own packages, which Pi resolves for the extensions it loads. With `VIBEST_SESSION_ID` it
serves the session (inbox rows taken in process and delivered as custom messages: the model gets the full text as Pi's `content`, and the TUI shows the two-line form from `details.detail` — Pi's own `display` boolean only means the pane shows the message: an
execution starts when Pi is idle; while it works only steered rows are taken and sent with `deliverAs: "steer"`, read
before its next model request; a person's prompt takes nothing; execution starts and ends are sent); without it it does
nothing. Tool calls go through the session's agent definition in vibestd. Only the TUI session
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
cannot answer; the extension answers Pi's `project_trust` with yes, not remembered, for a folder inside vibest's `worktrees`, so Pi writes nothing to its `trust.json`, and leaves any other folder to Pi. Every session's prompt is passed with
`--append-system-prompt`, after Pi's coding-assistant preamble, and no `--tools` list is passed, so the user's other
extensions keep their prompt sections and tools. A user prompt is Pi's
`input` event, except source `extension`, which is vibest's own deliveries. A prompt typed while Pi is idle is reported
when it starts a run (`before_agent_start` for a user message), not at `input`: Pi checks its model and API key after
`input`, and a prompt it refuses starts nothing, so it is not reported. The launch's own first prompt then stays
unaccepted, and vibestd ends that execution as not started and tells the creator, with the terminal's last lines. Pi refuses `--provider` without
`--model`, so a login chosen without a model is dropped and Pi starts on its own default (a known ceiling: pick that
provider's default model when quota routing on Pi matters).

The extension registers Pi's message renderer for the custom type `vibest`, which is that two-line form. It does not change how Pi draws its own tool calls or user messages.
