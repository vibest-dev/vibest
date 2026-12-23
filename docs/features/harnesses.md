# Harnesses and models

The harnesses (coding CLIs) vibest runs: Claude, Pi, Antigravity (agy), Grok Build (grok) and OpenCode (opencode) all come with vibest. Each capability below says what it is and when it
counts as working.

## H1. Listing harnesses

`vibest harness ls` shows one entry per loaded harness (Claude, Pi, agy, grok and opencode): its id, binary, version, a
`status` (`available`, or `missing`, `outdated`, `setup` or `plugin` with the message saying why it cannot start) and a
`listing` (`pending` until its first model listing ends, then `listed` with `listedAt` or `failed` with `listedAt` and the
reason). A harness whose CLI is missing says so. `status` is worked out again on every read; nothing watches the binary, the plugin files or the harness's config. The event stream sends a `harness.updated` row when a listing ends (start-up, a background listing after the 5 minutes, or a replaced or removed binary), after `vibest harness setup` applies a change, and when a read sees that the binary changed (the row then shows `pending`), so the stream and the list differ for at most one read about the binary. A plugin folder that disappeared or a config edited outside vibest shows on the next read and on the next `harness.updated` row, not as an event of its own. A client reads the list after the stream's `server.connected` and applies the rows that arrive after it. A peer's rows arrive on the same stream with its `environmentId`. On its relayed `server.connected`, refresh
with `vibest harness ls --environment-id <uuid>`. The local `environment.updated` reports a disconnection
([M9](environments.md#m9-listing-another-environments-harnesses-and-models)). A list covers one environment and never waits for model listing (H23).

## H2. Listing models

`vibest harness models <harness>` lists a non-empty set of models for an installed harness. A harness whose listing failed is refused with `HarnessListingFailed`: the reason (`timeout`, `no_list` or `failed`), the
harness's own text, and `retryAt`, when a request next lists it again; its `listing` shows the same; one that cannot start is refused with `HarnessUnavailable`. vibestd lists every harness's models once when it starts, keeps a list for 5 minutes (30 seconds
after a failure) and lists again in the background when someone asks after that; a reader gets the kept list at once.
`vibest harness models <harness> --environment-id <uuid>` lists another environment's models
([M9](environments.md#m9-listing-another-environments-harnesses-and-models)).

## H3. Doctor

`vibest doctor` prints one fact per line as `Name: state`: the version, vibestd, the config file and the defaults
(`not set` when unset), then a `Harnesses` section with one line per harness (`ready (10 models, default glm-5.4)`), a
`Runtimes` section with one line per runtime with its name and version (`herdr 0.9.5`, `herdr-core 0.1.22`) and, for
herdr, the state hook of each harness that can run on that same line, then the agents and plugins (built-in plugins
counted, yours named). A problem is stated once, on its own line, with `Fix: <command or action>` on that same line; an outdated harness's or one that needs setup's Fix is its status argv joined (`vibest harness upgrade <id>`, `vibest harness setup <id>`). When
one runtime is online with nothing failing, a runtime that is not installed or not started shows `not running (optional)` and is not an issue; a runtime that runs but cannot be used (an incompatible version) is an issue. Every issue carries a `Fix:`, a signed-out harness says `not signed in. Fix: run <harness> once and sign in`. A check vibestd does not answer is named as not checked and is an issue. The last line is the verdict:
`✔ No issues found.`, or `✘ N issues: <short list>. Run the Fix lines above.`. The
command exits 1 when there is at least one issue and 0 otherwise. `--json` prints the same report as one JSON object
(`ok`, `version`, `vibestd`, `defaults`, `harnesses`, `runtimes`, `agents`, `plugins`, `issues`); `--verbose` adds every
runtime check and the request counts (D14).

## H5. A run inherits the caller's harness

A local `vibest run` without `--harness` starts with the caller's harness, provider and model as one group, unless the
agent's definition names a harness. `session.start.before` hooks see that group; a hook that picks another harness
takes none of the caller's provider or model. A flag provider that differs from the caller's takes no model from it.
With nothing to inherit and no plugin picking a harness it fails saying there is no harness to inherit; a child session
never takes `defaultVibestHarness`, which applies only to a root session (H7).

## H6. Which harness `vibest` starts

`vibest --continue` or `vibest --resume <id>` reopens the session on the harness, provider and model it last used, and
no plugin changes them. `--harness` naming another harness keeps neither its provider nor its model, and `--provider`
naming another provider keeps no model. A new root session (bare `vibest`) without `--harness` runs on
`defaultVibestHarness` from `vibest.json`. When none is saved, an interactive terminal takes the only usable harness or asks,
and saves it (S69); any other start fails (H7).

Entering a project checks only that a harness can start there (its binary on `PATH`, vibest's plugin folder for it) and
lists no models, so it waits on no harness CLI; a harness that is installed but cannot answer (for example signed out)
is offered and fails when it starts. vibest never checks whether a harness is signed in and never signs one in: a
root session opened on a signed-out harness shows that harness's own login screen, and a `vibest run` agent that never
becomes ready fails saying the harness may be signed out and to sign in with its binary.

## H7. There is no built-in default harness

A bare `vibest` without `--harness` starts its root session on `defaultVibestHarness` from `vibest.json`. A user plugin that
picks another harness wins over it. With no `defaultVibestHarness`, a start without an interactive terminal fails saying no harness was chosen, naming
`--harness` and `vibest config set defaultVibestHarness <harness>`, and an interactive one asks (S69); vibest never falls back to Claude. A saved `defaultVibestHarness` that cannot start (missing,
not set up, or older than its minimum, H15) fails with that harness's status message, and no other harness is tried.

## H8. Every shipped harness is loaded

Claude, Pi, agy, grok and opencode are loaded without any line in `~/.vibest/vibest.json`, and `vibest harness ls` lists
each. Whether this machine can start one is checked only when it is asked for: a harness whose binary is on neither
vibestd's `PATH` nor its login shell's `PATH` (`$SHELL -lic env`, read on the first miss and kept) is listed as
unavailable saying so, and vibestd starts as usual. A harness installed after vibestd started is found without a
restart: a lookup by name (`vibest run --harness`, `vibest harness models` or `harness get`) reads the login shell's
`PATH` again when the binary is on neither, and then runs the harness with that `PATH`. `"-vibest.harness-agy"` (or another
`-vibest.harness-<id>`) in `plugins` removes one.

## H9. Antigravity (agy)

`agy` appears in `vibest harness ls` and its models in `vibest harness models agy`, read from the agy CLI without a model turn.
The usage list (`experimental.usage.list`) has no agy data: vibest runs no background usage probe for agy, because agy's print mode starts
an interactive OAuth in the browser when it is signed out. vibest never reads agy's own config or credential files and never
signs in.
The definition's `binary` can be pointed at a wrapper such as `agyx` by a plugin of the user's own; nothing assumes it is
named `agy`.

## H10. An agy session runs on its reports

`vibest run --harness agy -- <task>` starts agy with the task after the system prompt; the session records agy's conversation id from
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

## H12. An agy root session takes messages

With agy as the root session (`vibest --harness agy`) on herdr, a message sent while it is idle is typed into agy and
completes as an execution of the root session. Nothing is cleared before that message. That does not keep a draft
in the box unsent: on herdr the message is typed after the draft and submitted with it. A prompt the user types in the pane opens an execution at agy's first model call;
a message sent while it works waits for its `Stop`.

## H14. vibest's guard checks agy's tool calls

A tool call of an agy session that vibest's guard refuses (a herdr command, another project's folder) does not run, and
the session goes on. Ceiling: agy runs the tool when the hook cannot start or passes its timeout.

## H13. agy loads vibest's plugin for the session only

An agy session vibest starts loads vibest's hooks and skills from `~/.vibest/harnesses/agy`, a versionless link to the
install's `harnesses/agy` that vibestd keeps current. agy loads it once `vibest harness setup agy` (or choosing agy on the first run, S69)
has added that folder to `~/.gemini/config/plugins.json`, after showing the change and the user answering yes or pressing Enter; until
then `vibest harness ls` shows agy unavailable, naming the command. The launch adds no folder to agy's workspace
(`--settings {"allowNonWorkspaceAccess":true}` reaches the project folder and scratchpad), agy's other settings are not
changed, the hooks act only inside vibest sessions (vibest's skills are listed in every agy session), and vibest sets no status line and no title.

## H15. A harness older than its minimum version cannot start

A harness definition may declare a minimum version (`version.min`; claude 2.1.333, agy 1.5.20, opencode 2.4.5). vibestd reads the
installed version of every installed harness, whether or not it declares a minimum, from the harness's `--version` output (at most 3 seconds; a version at or above the minimum is kept, an older or unreadable one is read again next time, so an update behind a shim is seen); a
harness below its minimum shows unavailable in `vibest harness ls` and `vibest doctor` as
`<id> <installed> is too old (requires >= <min>). Run vibest harness upgrade <id>`, with `status.update` the argv
`["vibest", "harness", "upgrade", "<id>"]` (H25), and a session on it does not start. A version that cannot be read does not block.
`vibest harness ls` shows `version` and `minVersion`.

## H16. Grok Build (grok)

`grok` appears in `vibest harness ls` and its models in `vibest harness models grok`, read from `grok models` without a model
turn. The usage list (`experimental.usage.list`) has no grok data: vibest runs no background usage probe, because `grok usage` starts
grok's background service. vibest never reads grok's own config or credential files and never signs in.

## H17. A grok session runs on its reports

`vibest run --harness grok -- <task>` starts `grok --no-leader -s <id> --trust --rules <system prompt> --plugin-dir <vibest's grok plugin>`
with the task as its first prompt; an empty start sends no prompt. The launch passes `--trust`, so grok asks nothing about a new worktree and records its trust in
`~/.grok/trusted_folders.toml` (as agy records its trust in its settings). vibest registers nothing in `~/.grok`: its
`config.toml`, `hooks`, `installed-plugins` and `skills` stay as they were; what changes there is grok's own (that trust and its
session state). The `--plugin-dir` value is vibest's grok plugin directory (basename `grok`). grok refuses
`--add-dir`, so no other folder is added to the session. grok loads only the hooks of vibest's plugin, not skills: a grok
agent reads vibest's skills with `vibest skill get <name>`. The execution completes at grok's `Stop` with its last reply, fails
at `StopFailure` naming the error, and is interrupted at a `StopCancelled` the user caused (`vibest interrupt` sends
`Ctrl+C`). A `vibest send` while it is idle is typed as the next execution and the box is not cleared first (`Ctrl+A Ctrl+K` follows the tracked open execution (`Typed.prompt` or `openFirst`) after an observed stop (that execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status is not read); interrupt, a steered send, stop, and archive call that interrupt, and the keys can erase a draft typed during that execution. An unobserved stop sends no keys; `Esc Esc` would open grok's rewind picker). Not clearing first does not keep a draft unsent: the runtime may submit it with the message. When its
pane closes, the next send resumes the same grok harness session with `grok -r <id>`. A tool call vibest's guard refuses does not
run. Prompts and turn ends of grok's own subagents are not reported as the session's.

## H18. OpenCode (opencode)

`opencode` appears in `vibest harness ls` with its version (at least 2.4.5; `vibest harness upgrade opencode` updates it) and its models in
`vibest harness models opencode`, read from `opencode models --standalone` as `<provider>/<model>`. vibest never reads or writes
OpenCode's own config or credential files and never signs in.

## H19. An OpenCode session runs on vibest's plugin

`vibest run --harness opencode -- <task>` starts `opencode --standalone --auto --session ses_<id>` with the task as `--prompt`. vibest's
OpenCode plugin, the system prompt (the plugin's `systemBase64` option, base64 so OpenCode expands no `{env:…}` or `{file:…}` in it; the plugin appends it to the system prompt of every model request), vibest's skills and a chosen `<provider>/<model>` reach OpenCode only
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
the plugin hands messages to OpenCode's session queue, not to the input box; a steered message goes in with OpenCode's
`steer` delivery while it works (S85). A subagent's child session finishing does not end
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

## H24. Pi reports the conversation it switches to

A Pi root session reports its conversation when it starts. `/new`, `/resume` and `/fork` in its TUI each report the
conversation they open before the next execution, and that execution runs in it, in the same vibest session.

## H25. `vibest harness upgrade [<harness>]`

vibestd works out how each installed harness was installed from the real path of the file it runs (after links) and puts
the plan on `harness.get` and `harness.list` as `upgrade`: `{ type: "run", method, path, argv, env, directory }` or
`{ type: "unknown", path, fix }`; a missing harness has none. The first match wins:

| `method` | Real path                                         | Command                                                      |
| -------- | ------------------------------------------------- | ------------------------------------------------------------ |
| `mise`   | `/mise/installs/<tool>/` (not `node`)             | `mise upgrade <tool>`                                        |
| `bun`    | `<home>/install/global/node_modules/<pkg>/`       | `<home>/bin/bun add -g <pkg>@latest` with `BUN_INSTALL`      |
| `pnpm`   | `/pnpm/global/` or `/.pnpm/`                      | `<PNPM_HOME>/pnpm add -g <pkg>@latest` with `PNPM_HOME`      |
| `npm`    | `<prefix>/lib/node_modules/<pkg>/`                | `<prefix>/bin/npm install -g --prefix <prefix> <pkg>@latest` |
| `brew`   | `/Cellar/<name>/` or `/Caskroom/<name>/`          | `brew upgrade <name>` or `brew upgrade --cask <name>`        |
| `self`   | a fragment of the definition's `selfUpdate.paths` | the located binary with `selfUpdate.args` (`claude update`)  |

Anything else is `unknown`: vibest runs nothing and its fix is the harness's own update command, or "Update <path> with
the tool that installed it". `vibest harness upgrade <harness>` prints the version and path, `Running: <command>`, runs
the plan's argv with its env in its directory (the vibest home) in this terminal with no timeout, then reads the harness again:
`<id> upgraded: <before> → <after>`, `<id>: already <version>`, `not upgraded` with the fix, or `failed` with the
installer's exit code. When the version changed and sessions on the harness are running, it says they keep the old
version until they end; it restarts nothing. With no harness it upgrades every installed one in `harness ls` order, goes
on after a failure, and ends with `N upgraded, N already current, N not upgraded`. `--json` prints one
`HarnessUpgrade` object (`ok`, `harnesses[]` with `id`, `state`, `method`, `path`, `command`, `before`, `after`,
`exitCode`, `sessions`, `fix`) and sends the installer's own output to stderr. It exits 0 when every harness upgraded
or was already current (or none is installed) and 1 otherwise. vibest never asks the network for the newest version.
