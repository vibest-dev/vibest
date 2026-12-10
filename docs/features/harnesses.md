# Harnesses and models

The coding agents (harnesses) vibest runs: Claude, Pi, Antigravity (agy), Grok Build (grok), OpenCode (opencode) and Codex (codex) all come with vibest. Each capability below says what it is and when it
counts as working.

## H1. Listing harnesses

`vibest harness ls` shows one entry per loaded harness (Claude, Pi, agy, grok, opencode and codex): its id, binary, version, a
`status` (`available`, or `missing`, `outdated`, `setup` or `plugin` with the message saying why it cannot start) and a
`listing` (`pending` until its first model listing ends, then `listed` with `listedAt` or `failed` with `listedAt` and the
reason). A harness whose CLI is missing says so. `status` is worked out again on every read; nothing watches the binary, the plugin files or the harness's config. The watch stream sends a `Harness` row when a listing ends (start-up, a background listing after the 5 minutes, or a replaced or removed binary), after `vibest harness setup` applies a change, and when a read sees that the binary changed (the row then shows `pending`), so the stream and the list differ for at most one read about the binary. A plugin folder that disappeared or a config edited outside vibest shows on the next read and on the next `Harness` row, not as an event of its own. A client subscribes to the watch stream first and then reads the list: the Snapshot carries no harness rows, and a client that reads first can miss a change in between. Another machine's rows come on the same stream tagged with `machine`, the way its sessions and projects do: read once each time it connects or reconnects, then each change; while it is away nothing comes (its `Machine` row says so). A client that subscribes after that machine connected reads its rows once with `vibest harness ls --machine <name>` (`GET /api/harness?machine=<name>`). `--machine <name>` lists another machine's harnesses (see
[machines.md](machines.md) M9). The list is the whole machine's and never waits on a harness listing its models (H23).

## H2. Listing models

`vibest harness models <harness>` lists a non-empty set of models for an installed harness (`id`, `name`, `default` and
`provider` when it has one). A harness whose listing failed is refused with `HarnessListingFailed`: the reason (`timeout`, `no_list` or `failed`), the
harness's own text, and `retryAt`, when a request next lists it again; its `listing` shows the same; one that cannot start is refused with `HarnessUnavailable`. `vibest harness models` asks every
available harness at once and prints one entry per harness: its models, or the error that refused them. vibestd lists every harness's models once when it starts, keeps a list for 5 minutes (30 seconds
after a failure) and lists again in the background when someone asks after that; a reader gets the kept list at once.

## H3. Doctor

`vibest doctor` groups what it checks (coding agents, herdr, vibestd, plugins), puts a line saying how to fix each
problem under it, and ends with a verdict: one line per harness, and a herdr line for each harness that can run. Each
runtime shows its name and version (`herdr 0.9.5`, `herdr-core 0.1.22`). When one runtime is online with nothing failing,
a runtime that is not installed or not started is a note, not a problem, so a machine with only one of them is
`Ready.`; with none online, each is a problem.

## H5. A run inherits the caller's harness

`vibest run` without a harness takes the caller's harness, provider and model: from the session that runs it. Naming a
harness drops the provider and model. With nothing to inherit and nothing choosing a harness (the builtin default removed
with `"-vibest.harness-default"`, or Claude not available, and no plugin picking one), it fails saying there is no harness to
inherit; otherwise the default applies (H7).

## H6. `vibest` reuses the entry session's last harness

`vibest` without `--harness` starts the harness the project's entry session last used. A project's first start without
`--harness` runs on `defaultHarness` from `vibest.json` when that harness is available, else on Claude when Claude is available, and fails asking for `--harness` when it is not or when
`"-vibest.harness-default"` is in `vibest.json`'s `plugins`.

Entering a project checks only that a harness can start there (its binary on `PATH`, vibest's plugin folder for it) and
lists no models, so it waits on no harness CLI; a harness that is installed but cannot answer (for example signed out)
is offered and fails when it starts. vibest never checks whether a harness is signed in and never signs one in: an
entry session opened on a signed-out harness shows that harness's own login screen, and a `vibest run` agent that never
becomes ready fails saying the harness may be signed out and to sign in with its binary.

## H7. The default harness is Claude

A project's first bare `vibest` without `--harness` starts its entry session on Claude when Claude is available. A user
plugin that picks another harness wins over the default. When Claude cannot start the start fails saying there is no
harness to inherit.

## H8. Every shipped harness is loaded

Claude, Pi, agy, grok, opencode and codex are loaded without any line in `~/.vibest/vibest.json`, and `vibest harness ls` lists
each. Whether this machine can start one is checked only when it is asked for: a harness whose binary is not on
`PATH` is listed as unavailable saying so, and vibestd starts as usual. `"-vibest.harness-agy"` (or another
`-vibest.harness-<id>`) in `plugins` removes one.

## H9. Antigravity (agy)

`agy` appears in `vibest harness ls` and its models in `vibest harness models`, read from the agy CLI without a model turn.
The usage list (`usage.list`) has no agy data: vibest runs no background usage probe for agy, because agy's print mode starts
an interactive OAuth in the browser when it is signed out. vibest never reads agy's own config or credential files and never
signs in.
The definition's `binary` can be pointed at a wrapper such as `agyx` by a plugin of the user's own; nothing assumes it is
named `agy`.

## H10. An agy session runs on its reports

`vibest run agy -- <task>` starts agy with the task after the system prompt; the session records agy's conversation id from
its `SessionStart`, and the execution completes at agy's `Stop` with the reply from the transcript that `Stop` names
(`transcriptPath`): after the last `USER_INPUT`, each `MODEL` `PLANNER_RESPONSE` sets the reply to its `content` only when
that step is `DONE`, has no `tool_calls`, and `content` is a string, and clears it otherwise. vibestd reads that file while
handling the hook, on the machine where agy wrote it. The reply is empty, and the execution still ends, when the path is
missing, relative, unreadable, or the file is not in that shape (an agy format change shows as no reply, not as the wrong
text). `vibest read` still shows the terminal. A
`vibest send` while it is idle is the next execution. When its pane closes, the next send resumes the same conversation
with `agy --conversation`.

## H11. agy runs on herdr-core

On herdr-core, which has no state for agy, a session vibest starts takes its first message in its launch argv (`agy
--prompt-interactive`) and completes it at `Stop`; a message sent when it is idle again is typed and completes; after
its terminal is gone, a message resumes the same conversation with that message in the argv.

## H12. An agy entry session takes messages

With agy as the entry session (`vibest --harness agy`) on herdr, a message sent while it is idle is typed into agy and
completes as an execution of the entry session. A draft the user left in its input box is not erased when a message is
typed, and the message arrives. A prompt the user types in the pane opens an execution at agy's first model call;
a message sent while it works waits for its `Stop`.

## H14. vibest's guard checks agy's tool calls

A tool call of an agy session that vibest's guard refuses (a herdr command, another project's folder) does not run, and
the session goes on. Ceiling: agy runs the tool when the hook cannot start or passes its timeout.

## H13. agy loads vibest's plugin for the session only

An agy session vibest starts loads vibest's hooks and skills from `~/.vibest/harnesses/agy`, a versionless link to the
install's `harnesses/agy` that vibestd keeps current. agy loads it once `vibest harness setup agy` (or `vibest onboard`)
has added that folder to `~/.gemini/config/plugins.json`, after showing the change and the user answering `y`; until
then `vibest harness ls` shows agy unavailable, naming the command. The launch adds no folder to agy's workspace
(`--settings {"allowNonWorkspaceAccess":true}` reaches the project folder and scratchpad), agy's other settings are not
changed, the hooks act only inside vibest sessions (vibest's skills are listed in every agy session), and vibest sets no status line and no title.

## H15. A harness older than its minimum version cannot start

A harness definition may declare a minimum version (`version.min`; claude 2.1.316, agy 1.5.20, opencode 2.4.5, codex 0.175.0). vibestd reads the
installed version from the harness's `--version` output (at most 3 seconds; a version at or above the minimum is kept, an older or unreadable one is read again next time, so an update behind a shim is seen); a
harness below its minimum shows unavailable in `vibest harness ls` and `vibest doctor` as
`<id> <installed> is too old (requires >= <min>). Run <update command>` (or `Update <id> yourself` when the harness
names no update command), and a session on it does not start. A version that cannot be read does not block.
`vibest harness ls` shows `version` and `minVersion`.

## H16. Grok Build (grok)

`grok` appears in `vibest harness ls` and its models in `vibest harness models`, read from `grok models` without a model
turn. The usage list (`usage.list`) has no grok data: vibest runs no background usage probe, because `grok usage` starts
grok's background service. vibest never reads grok's own config or credential files and never signs in.

## H17. A grok session runs on its reports

`vibest run grok -- <task>` starts `grok --no-leader -s <id> --trust --plugin-dir <vibest's grok plugin>` with the task after the
system prompt. The launch passes `--trust`, so grok asks nothing about a new worktree and records its trust in
`~/.grok/trusted_folders.toml` (as agy records its trust in its settings); nothing else in `~/.grok` changes. grok refuses
`--add-dir`, so no other folder is added to the session. grok loads only the hooks of vibest's plugin, not skills: a grok
agent reads vibest's skills with `vibest skill get <name>`. The execution completes at grok's `Stop` with its last reply, fails
at `StopFailure` naming the error, and is interrupted at a `StopCancelled` the user caused (`vibest interrupt` sends
`Ctrl+C`). A `vibest send` while it is idle is typed as the next execution; a draft in the box is not cleared (`Ctrl+A Ctrl+K`, sent only after vibest interrupts an execution it typed, empties the box; `Esc Esc` would open grok's rewind picker). When its
pane closes, the next send resumes the same grok harness session with `grok -r <id>`. A tool call vibest's guard refuses does not
run. Prompts and turn ends of grok's own subagents are not reported as the session's.

## H18. OpenCode (opencode)

`opencode` appears in `vibest harness ls` with its version (at least 2.4.5; `opencode upgrade` updates it) and its models in
`vibest harness models`, read from `opencode models --standalone` as `<provider>/<model>`. vibest never reads or writes
OpenCode's own config or credential files and never signs in.

## H19. An OpenCode session runs on vibest's plugin

`vibest run opencode -- <task>` starts `opencode --standalone --auto --session ses_<id>` with the task as `--prompt`. vibest's
OpenCode plugin, the system prompt (as an instruction file), vibest's skills and a chosen `<provider>/<model>` reach OpenCode only
through `OPENCODE_CONFIG_CONTENT` for that launch; a caller's `--env` (for example `OPENCODE_CONFIG` naming the user's own provider
file) is merged by OpenCode itself. The plugin reports each prompt and each execution's end to vibestd: an execution completes with
the text of OpenCode's last reply, fails naming OpenCode's error (`provider.rate-limit: …` counts as a usage limit), and is
interrupted when OpenCode reports it interrupted. `vibest interrupt` presses no key: it reaches the plugin over the session's
inbox stream, and the plugin calls OpenCode's plain session interrupt for the session it reports to vibestd, so the interrupted
message stays in OpenCode's history and nothing is put into or taken from the input box; a message sent right after the interrupt
is delivered as one turn after it. OpenCode's own `Esc Esc` stays the person's, with OpenCode's take-back of a prompt not yet answered. Messages for the session are pulled by the
plugin from vibestd and handed to OpenCode as its next prompt once the current execution ends; the prompt begins with the same `Message from` line
the other harnesses show, naming the sender. A tool call vibest's guard refuses
fails with the guard's reason as the tool's result and the session goes on; when vibestd cannot be reached the call is refused. A
prompt typed in the pane is reported as the session's input. After the session process ends, the next send resumes the same
OpenCode session (`--session ses_<id>`) with its history; the plugin's TUI part submits the launch's `--prompt` from OpenCode's own
input box once OpenCode has its agents and models, and stops at a key the person presses. This reads OpenCode's own TUI
state (the shown route, the focused editor, the loaded agents and models) and was verified on OpenCode 2.4.5; on a version
where those checks never hold, nothing is submitted by a guess: the message stays visibly unsent in OpenCode's input box,
and the execution ends `not_started` with the usual notice to the creator, which still has the message. When OpenCode admits the
launch prompt, the plugin switches the session to the model vibest names; when vibest names none, a new session gets OpenCode's
default model and a resumed session keeps the model it already has. Prompts of OpenCode's own subagent sessions are not reported as the session's.

## H20. OpenCode keeps the person's draft and its own subagents apart

A draft typed in OpenCode's input box stays there, unsent, while a `vibest send` is delivered as its own execution, because
the plugin hands messages to OpenCode's session queue, not to the input box. A subagent's child session finishing does not end
the parent's execution or give it the child's reply.

## H21. OpenCode with a real model

With a real model (GLM 5.4 through an Anthropic-compatible provider whose key OpenCode reads from an environment variable),
an OpenCode session's first task and a later `vibest send` each complete with the model's reply.

## H22. A resumed OpenCode session keeps its model

With no model named by vibest and none in OpenCode's config, a send that resumes an OpenCode session runs on that session's
own model, even after another session ran on a different model.

## H23. One slow harness holds up nothing else

A harness whose model listing hangs or fails holds up nothing else: right after vibestd starts, `vibest harness ls` answers at
once and `vibest run` with another harness starts without waiting on it. `vibest harness models <harness>` then names the
failure (a listing is given up after 15 seconds). Routing still offers such a harness; a session started with it is refused
before launch with the reason its models could not be listed.

## H24. Codex (codex)

`codex` appears in `vibest harness ls` with its version (at least 0.175.0; `codex update` updates it) and its models in
`vibest harness models`, read from `codex debug models` without a model turn. The usage list (`usage.list`) has no codex
data. vibest never reads Codex's own config or credential files and never signs in.

## H25. A Codex session runs on its hooks

`vibest run codex -- <task>` starts `codex --no-daemon --dangerously-bypass-approvals-and-sandbox
--dangerously-bypass-hook-trust` with the task after the system prompt. vibest's hooks reach Codex for this launch only, in
the argv (`-c hooks.<Event>=…`), and so does the trust of the session's folder (`-c projects=…`), so Codex asks nothing
about a new worktree; Codex's own config and its trusted-hook state are not changed. `--dangerously-bypass-hook-trust` means that in this launch every enabled hook that is not managed runs without review, vibest's and any other, including hooks a repository carries in its own `.codex` folder in the worktree. `--no-daemon` keeps the session out of
Codex's shared background app server, so the hooks run in the pane with its `VIBEST_*` environment. The project folder and
the scratchpad are added with `--add-dir`. Codex loads no vibest skills: a codex agent reads them with `vibest skill get
<name>`. The session records its Codex session id at `SessionStart`. The execution completes at Codex's `Stop` with its last reply. `vibest interrupt` sends `Esc` and ends the execution interrupted once the runtime reports the pane no longer working, which is after Codex has left the turn, so a send right after it is typed as its own execution (Codex leaves its input box empty). A `vibest send` while it is idle is typed as the next execution. When its pane closes, the next send resumes the
same Codex session with `codex resume <id>`, history included. A shell command or an `apply_patch` vibest's guard refuses
does not run, and the session goes on; when vibestd cannot be reached the call is refused. Prompts and turn ends of Codex's
own subagents are not reported as the session's.

Partial: Codex runs no hook when a model API error ends a turn (codex 0.175 runs `PostModelRequest` with
`status: failed` per attempt, but nothing marks the last attempt, and no `Stop` follows). Such an execution ends `lost`
once the runtime reports the pane idle and no execution-end hook came within 10 seconds; it carries vibest's text, not
Codex's error, so a usage limit is not recognised. Partial too: an `Esc` a person presses in the pane ends the execution `lost` after that same wait, not interrupted; Codex's `Interrupt` hook is not used, because Codex runs it before its interface leaves the turn, and a message typed at that moment would run inside the ending turn without a prompt hook.
