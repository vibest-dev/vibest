# Harnesses and models

Vibest ships integrations for Claude Code, Codex (`codex`), Pi, oh-my-pi (`omp`), Antigravity (`agy`), Grok Build (`grok`), OpenCode (`opencode`),
GitHub Copilot CLI (`copilot`), Kilo (`kilo`), Kimi Code (`kimi`), Qwen Code (`qwen`) and Mistral Vibe (`vibe`).
Install the coding CLIs you want to use separately.

## H1. Listing harnesses

`vibest harness ls` shows one entry per loaded harness (Claude, Codex, Pi, omp, agy, grok, opencode, copilot, kilo, kimi, qwen and vibe): its id, binary, version, a
`status` (`available`, or `missing`, `outdated`, `setup` or `plugin` with the message saying why it cannot start) and a
`listing` (`pending` until its first model listing ends, then `listed` with `listedAt` or `failed` with `listedAt` and the
reason). A harness whose CLI is missing says so. `status` is worked out again on every read; nothing watches the binary, the plugin files or the harness's config. The event stream sends a `harness.updated` row when a listing ends (start-up, a background listing after the 5 minutes, or a replaced or removed binary), after `vibest harness setup` applies a change, when a read sees that the binary changed (the row then shows `pending`), and when a read sees `status` change kind (for example a plugin folder that disappeared or a config edited outside vibest), so the stream and the list differ for at most one read. A client reads the list after the stream's `server.connected` and applies the rows that arrive after it. A peer's rows arrive on the same stream with its `environmentId`. On its relayed `server.connected`, refresh
with `vibest harness ls --environment <environment>`. The local `environment.updated` reports a disconnection
([M9](environments.md#m9-listing-another-environments-harnesses-and-models)). A list covers one environment and never waits for model listing (H23).

## H2. Listing models

`vibest harness models <harness>` lists a non-empty set of models for an installed harness; one without a model list (H30, H32, H33) answers an empty one, and a named model is passed to it unchecked. A harness whose listing failed is refused with `HarnessListingFailed`: the reason (`timeout`, `no_list` or `failed`), the
harness's own text, and `retryAt`, when a request next lists it again; its `listing` shows the same; one that cannot start is refused with `HarnessUnavailable`. vibestd lists models for available harnesses at startup, keeps a list for 5 minutes (30 seconds
after a failure) and lists again when someone asks after that: a reader gets a kept list at once while the new listing runs in the background, and waits for the new listing after a failure. A
listing that times out does not replace the models known before it, unless the program was replaced since.
The model marked `default` is the one the harness says it runs with when none is named; none is marked when it does not say. Pi's list
holds only what Pi lists: a Pi that has no model until the person chooses one marks none.
`vibest harness models <harness> --environment <environment>` lists another environment's models
([M9](environments.md#m9-listing-another-environments-harnesses-and-models)).

## H3. Doctor

`vibest doctor` prints one fact per line as `Name: state`: the version, vibestd, the config file and the defaults
(`not set` when unset), then a `Harnesses` section with one line per harness (`ready (10 models, default glm-5.4)`), a
`Runtimes` section with one line per runtime with its name and version (`herdr 0.9.5`, `herdr-core 0.1.22`) and, for
herdr, the state hook of each harness that can run on that same line, then the agents and plugins (built-in plugins
counted, yours named). A problem is stated once, on its own line, with `Fix: <command or action>` on that same line; an outdated harness's or one that needs setup's Fix is its status argv joined (`vibest harness upgrade <id>`, `vibest harness setup <id>`). When
one runtime is online with nothing failing, a runtime that is not installed or not started shows `not running (optional)` and is not an issue, and an online runtime that is not `defaultVibestRuntime` whose only failing checks are missing state hooks shows `online (optional; state hooks not installed for <harnesses>)` and is not an issue; a runtime that runs but cannot be used (an incompatible version, an outdated or unreported state hook, or another failing check) is an issue. While no runtime is online, only `defaultVibestRuntime`, or herdr-core when it is not set, is an issue. When one harness is ready, one that is not installed shows `not installed (optional)`, one that is outdated shows `<id> <installed> is too old (optional). Fix: vibest harness upgrade <id>`, one that does not start shows `does not start (optional). Fix: <what helps>`, and none of them is an issue, unless it is `defaultVibestHarness`. While none is installed, each says `not installed. Fix: <its install command>`, and together they are one issue; once one is installed, the missing ones are optional. Every issue carries a `Fix:`, a signed-out harness says `not signed in. Fix: run <harness> once and sign in`; on macOS the Fix adds what to do when that harness already works in a terminal on the Mac's desktop: run `vibest server restart` in that terminal, because a vibestd started over ssh may not see that sign-in ([the macOS login session](../design/server.md#the-macos-login-session)). A check vibestd does not answer is named as not checked and is an issue. The last line is the verdict:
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

`vibest --continue` or `vibest --resume <id>` reopens the session on its last harness, provider and model. Plugins
cannot change them. Changing the harness with `--harness` drops both provider and model; changing the provider with
`--provider` drops the model.

For a new root session, `--harness` wins. Otherwise the agent definition can supply a harness and a routing plugin
can change the choice before Vibest tries the saved default (H7). See [harness choice](../design/architecture.md#9-harness-choice).

Entry checks availability, including the binary’s version, plugin folder and required setup. It does not wait for a
model listing or sign the user in. A signed-out harness can show its own login screen. If a child never becomes ready,
Vibest suggests signing in with the harness CLI.

## H7. There is no built-in default harness

If nothing chose a harness for a new root, Vibest uses `defaultVibestHarness` from `vibest.json`. If that harness
cannot start, the start fails with its status and no other harness is tried. Without a saved choice, an interactive
terminal asks or takes the only usable harness (S69). Otherwise the error names `--harness` and
`vibest config set defaultVibestHarness <harness>`. Vibest never falls back to Claude.

## H8. Every shipped harness is loaded

Without any config, `vibest harness ls` lists all eleven integrations. A binary missing from both vibestd's `PATH` and
its login shell's `PATH` is unavailable but does not block startup. vibestd starts with the login shell's `PATH`
([D2](server.md#d2-starting-the-server)) and reads it once more in the background when it is up. vibestd's own list, also the one a harness is chosen from, waits for no login shell. A lookup by name, such as `vibest harness models <harness>`, reads it again when the harness is missing,
too old ([H15](#h15-a-harness-older-than-its-minimum-version-cannot-start)) or does not start, so a new install or a changed Node.js works without restarting vibestd. So do every start for its own harness, `vibest harness upgrade`, `vibest harness ls` and `vibest doctor`, and bare `vibest` before it says that no coding agent can start (S69).
Vibest asks a login shell without vibestd's own `PATH`, because nvm keeps a Node.js it finds there; a Node.js chosen for one shell only (`nvm use` without `nvm alias default`) is not seen. The shell's `PATH` goes first only when the harness asked for is good there, or has the newer Node.js there that it needs ([H25](#h25-vibest-harness-upgrade-harness)), and every other installed one stays good; a missing harness is otherwise
found behind the present `PATH`; a later answer replaces the earlier one.
When the Node.js changed while the old one was still good enough, each start of an agent asks the login shell in the background, never twice at once; no start waits for it, so the new one is used from the next start after that question has ended and its answer was checked. Vibest looks at the answer when `node` or the harness there is another file (by its real path) than on the login `PATH` it last followed; a question asked for another harness does not count as followed.
Every terminal Vibest opens starts with the `PATH` the harness was checked on, so what is checked is what opens; the person's shell files run on top of it, and `vibest run --env PATH=…` goes before it. Remove a definition with `-vibest.harness-<id>` in `plugins`.

## H9. Antigravity (agy)

`agy` appears in `vibest harness ls` and its models in `vibest harness models agy`, read from the agy CLI without a model turn.
The usage list (`experimental.usage.list`) has no agy data: vibest runs no background usage probe for agy, because agy's print mode starts
an interactive OAuth in the browser when it is signed out. Vibest checks agy's plugin registration (H13) but does not
read its credentials or sign in.

## H10. An agy session runs on its reports

`vibest run --harness agy -- <task>` starts agy with the task after the system prompt; the session records agy's conversation id from
its `SessionStart`, and the execution completes at agy's `Stop` with the reply from the transcript that `Stop` names
(`transcriptPath`): after the last `USER_INPUT`, each `MODEL` `PLANNER_RESPONSE` sets the reply to its `content` only when
that step is `DONE`, has no `tool_calls`, and `content` is a string, and clears it otherwise. vibestd reads that file while
handling the hook, on the machine where agy wrote it. The reply is empty, and the execution still ends, when the path is
missing, relative, unreadable, or the file is not in that shape (an agy format change shows as no reply, not as the wrong
text). `vibest read` still shows the terminal. A
`vibest send` while it is idle is the next execution. When its pane closes, the next send resumes the same conversation
with `agy --conversation`. After `/clear` the session follows the new conversation from its first prompt.

agy reports nothing when a turn is stopped. After `vibest interrupt` or `vibest send --steer` presses Esc, the execution ends
as interrupted when agy's screen shows `Interrupted`, and waiting messages are typed. When the screen does not show it
within 10 seconds the turn may still be running, so the execution stays open and the command says so. While agy asks
something in its terminal, Esc only skips the question; Vibest then presses it once more, if the same turn still runs.

When agy's turn left a plan to review, a message the person wrote is typed as their answer to it: `vibest send` from their
own terminal, a client, or an answer to the listed question ([S96](sessions.md#s96-answering-what-an-agent-asks)). A
message of another agent, or of vibest, waits until the turn that follows ends, so it never stands for the person's yes.
Vibest types only while agy's screen shows the plan above its input box: with the `/artifact` panel open, or anything else
on the screen, the message waits until the plan is answered or the next message comes.

## H11. agy runs on herdr-core

On herdr-core, which has no state for agy, a session vibest starts gets its first message typed once agy has its
[feature flags](../../packages/harness-agy/README.md), and completes it at `Stop`; a message sent when it is idle again is
typed and completes; after its terminal is gone, a message resumes the same conversation and is typed the same way.

## H12. An agy root session takes messages

With agy as the root session (`vibest --harness agy`) on herdr, a message sent while it is idle is typed into agy and
completes as an execution of the root session. Nothing is cleared before that message. That does not keep a draft
in the box unsent: on herdr the message is typed after the draft and submitted with it. A prompt the user types in the pane opens an execution at agy's first model call;
a message sent while it works waits for its `Stop`.

## H14. vibest's guard checks agy's tool calls

A call refused by the [guard](plugins.md#g21-tool-calls-are-guarded-with-toolhookexperimentalexecutebefore) does not
run and the session continues. If the hook cannot start or times out, agy runs the tool.

## H13. agy loads vibest's plugin for the session only

An agy session vibest starts loads vibest's hooks and skills from `~/.vibest/harness/plugins/agy`; `harness/plugins` is a
versionless link to the install's plugins that vibestd keeps current, so an upgrade asks nothing again. agy loads it once `vibest harness setup agy` (or choosing agy on the first run, S69)
has added that folder to `~/.gemini/config/plugins.json`, after asking (S69 and `vibest harness setup` ask in three lines,
and only `y` or `yes` writes). An entry vibest 0.0.13 or before added (`~/.vibest/harnesses/agy`) is replaced the same way; until
then `vibest harness ls` shows agy unavailable, naming the command. The launch adds no folder to agy's workspace
(`--settings {"allowNonWorkspaceAccess":true}` reaches the project folder and scratchpad), agy's other settings are not
changed, the hooks act only inside vibest sessions (vibest's skills are listed in every agy session), and vibest sets no status line and no title.

## H15. A harness older than its minimum version cannot start

A harness definition may declare a minimum version (`version.min`; claude 2.1.333, pi 0.84.3, agy 1.5.20, opencode 2.4.5, codex 0.173.0, kilo 7.11.3, kimi 2.12.0). vibestd reads the
installed version of every installed harness, whether or not it declares a minimum, from the harness's `--version` output (stdout, or stderr when it ended well and stdout has none; at most 3 seconds; a version at or above the minimum is kept, an older or unreadable one is read again next time, so an update behind a shim is seen); a
harness below its minimum shows unavailable in `vibest harness ls` and `vibest doctor` as
`<id> <installed> is too old (requires >= <min>). Run vibest harness upgrade <id>`, with `status.update` the argv
`["vibest", "harness", "upgrade", "<id>"]` (H25; `vibest doctor` shortens the line of one that is optional, H3), and a session on it does not start: not a new one, and not one that `--continue`, `--resume` or a message would start again. It is refused before a terminal opens and before a running session is moved. What has to happen before the update
(`version.beforeUpdate`) stands before that command: for Pi, `If node -v is below 22.19, update Node.js first: https://nodejs.org. Then run vibest harness upgrade pi`. Pi 0.84.3 is the first that
takes `--` before the prompt, which every task is started with. On Node.js 20, npm installs Pi 0.74.2, and a newer Pi does not start. A harness whose `--version` ends with an error
and names no version on stdout is refused in the same way, for Pi with `pi does not start. If node -v is below 22.19, update Node.js first: https://nodejs.org. Then run vibest again`, for
one without `version.beforeUpdate` with `<id> does not start. Run <binary> --version to see why, then run vibest again`; its status is `outdated` too, and `vibest doctor` says `does not start` with the rest of that sentence as its Fix (H3). A
version that cannot be read for another reason does not block.
`vibest harness ls` shows `version` and `minVersion`.

## H16. Grok Build (grok)

`grok` appears in `vibest harness ls` and its models in `vibest harness models grok`, read from `grok models` without a model
turn. The usage list (`experimental.usage.list`) has no grok data: vibest runs no background usage probe, because `grok usage` starts
grok's background service. vibest never reads grok's own config or credential files and never signs in.

## H17. A grok session runs on its reports

`vibest run --harness grok -- <task>` passes `--no-leader`, a session id, `--always-approve`, `--trust`, the system
prompt as `--rules` and the plugin directory as `--plugin-dir`. The task is the first prompt; an empty start sends
none. Grok refuses `--add-dir`, so no other folder is added. See [I16](integrations.md#i16-grok-build-runs-vibests-plugin-for-the-process-only)
for plugin loading and trust. The execution completes at grok's `Stop` with its last reply, fails
at `StopFailure` naming the error, and is interrupted at a `StopCancelled` the user caused (`vibest interrupt` sends
`Ctrl+C`, and once more when the first one only took a question of grok's away and the same turn still runs). A `vibest send` while it is idle is typed as the next execution and the box is not cleared first (`Ctrl+A Ctrl+K` follows the tracked open execution (`Typed.prompt` or `openFirst`) after an observed stop (that execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status never confirms a stop, it only decides whether `Ctrl+C` is pressed once more); interrupt, a steered send, stop, and archive call that interrupt, and the keys can erase a draft typed during that execution. An unobserved stop sends no keys; `Esc Esc` would open grok's rewind picker). Not clearing first does not keep a draft unsent: the runtime may submit it with the message. When its
pane closes, the next send resumes the same grok harness session with `grok -r <id>`. A tool call vibest's guard refuses does not
run. Prompts and turn ends of grok's own subagents are not reported as the session's.

## H18. OpenCode (opencode)

`opencode` appears in `vibest harness ls` with its version (at least 2.4.5; `vibest harness upgrade opencode` updates it) and its models in
`vibest harness models opencode`, read from `opencode models --standalone` as `<provider>/<model>`. Their names, as OpenCode's own terminal shows
them, and their efforts come from its sessions: until one has run since vibestd started, a model is named by its id. vibest never reads or writes
OpenCode's own config or credential files and never signs in.

## H19. An OpenCode session runs on vibest's plugin

`vibest run --harness opencode -- <task>` starts `opencode --standalone --auto --session ses_<id>` with the task as `--prompt`. vibest's
OpenCode plugin, the system prompt (the plugin's `systemBase64` option, base64 so OpenCode expands no `{env:…}` or `{file:…}` in it; the plugin appends it to the system prompt of every model request), vibest's skills and a chosen `<provider>/<model>` reach OpenCode only
through `OPENCODE_CONFIG_CONTENT` for that launch; a caller's `--env` (for example `OPENCODE_CONFIG` naming the user's own provider
file) is merged by OpenCode itself. The plugin reports each prompt and each execution's end to vibestd: an execution completes with
the text of OpenCode's last reply, fails naming OpenCode's error (`provider.rate-limit: …` counts as a usage limit; OpenCode's terminal says `idle` then, and the
session's status is `error` until the next turn), and is
interrupted when OpenCode reports it interrupted. `vibest interrupt` presses no key: it reaches the plugin over the session's
inbox stream, and the plugin calls OpenCode's plain session interrupt for the session it reports to vibestd, so the interrupted
message stays in OpenCode's history and nothing is put into or taken from the input box; a message sent right after the interrupt
is delivered as one turn after it. OpenCode's own `Esc Esc` stays the person's, with OpenCode's take-back of a prompt not yet answered. Messages for the session are pulled by the
plugin from vibestd and handed to OpenCode as its next prompt once the current execution ends. A person's message is an ordinary prompt that begins with the `Message from User`
line. Any other batch goes in as OpenCode's synthetic message: the model gets the sender's line and the full text, and the TUI shows only the lines the other harnesses show. A tool call vibest's guard refuses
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
`steer` delivery while it works (S85). A message goes to the conversation the terminal shows, which the plugin's TUI part tells
its server part. On OpenCode's start screen, before the first prompt or after `/new`, the plugin creates a conversation with the
model chosen there, the message is its first prompt, and the terminal opens it; a draft on the start screen is back at the next
`/new`. A new model, effort or command given through the api (S98) goes there too, and the chat reports what that conversation
runs with. A turn that still runs when the person leaves its conversation keeps its own model, takes the steered messages and
is the one a stop ends. A subagent's child session finishing does not end the parent's execution or give it the child's reply.

## H21. OpenCode with a real model

With a real model (GLM 5.4 through an Anthropic-compatible provider whose key OpenCode reads from an environment variable),
an OpenCode session's first task and a later `vibest send` each complete with the model's reply.

## H22. A resumed OpenCode session keeps its model

With no model named by vibest and none in OpenCode's config, a send that resumes an OpenCode session runs on that session's
own model, even after another session ran on a different model.

## H23. One slow harness holds up nothing else

A harness whose model listing hangs or fails holds up nothing else: right after vibestd starts, `vibest harness ls` answers at
once and `vibest run` with another harness starts without waiting on it. `vibest harness models <harness>` then names the
failure (a listing is given up after 15 seconds). Routing still offers the harness. If its models cannot be listed,
`vibest run` refuses a child before launch and gives the reason. A new root session does not wait for the listing.

## H24. Pi reports the conversation it switches to

A Pi root session reports its conversation when it starts. `/new`, `/resume` and `/fork` in its TUI each report the
conversation they open before the next execution, and that execution runs in it, in the same vibest session.

## H25. `vibest harness upgrade [<harness>]`

vibestd works out how each installed harness was installed from the real path of the file it runs (after links) and puts
the plan on `harness.get` and `harness.list` as `upgrade`: `{ type: "run", method, path, argv, env, directory }` or
`{ type: "unknown", path, fix }`; a missing harness has none. The first matching installer wins: mise (except node),
bun, pnpm, npm, Homebrew formula or cask, then the harness’s own updater. For bun, pnpm and npm, Vibest prefers the
executable beside the install and otherwise looks on `PATH`. npm runs with `--engine-strict`: it refuses a version that does not
run on the Node.js in use. An install of Pi's deprecated package `@mariozechner/pi-coding-agent` gets
`@earendil-works/pi-coding-agent` instead, for npm with `--force`, which it needs to replace another package's command. bun, and npm with `--force`, do not look at the
Node.js in use, so vibestd does it first: when the `node` on vibestd's `PATH` is older than `version.node` (22.19.0 for Pi) and the login shell's is not, a harness below its minimum version, or one that does not
start, is looked up and upgraded with the login shell's `PATH` ([H8](#h8-every-shipped-harness-is-loaded)). When it lies in a `node_modules` folder and the `node` in use is still too old, its plan is `unknown` with the message of [H15](#h15-a-harness-older-than-its-minimum-version-cannot-start) as the fix. `vibest harness upgrade` then
prints `<id>: not upgraded: <message>`, runs nothing, and the installed one stays.

Anything else is `unknown`: vibest runs nothing and its fix is the harness's own update command, or "Update <path> with
the tool that installed it". `vibest harness upgrade <harness>` prints the version and path, `Running: <command>`, runs
the plan's argv with its env in its directory (the vibest home) in this terminal with no timeout, then reads the harness again:
`<id> upgraded: <before> → <after>`, `<id>: already <version>`, `not upgraded` with the fix, or `failed` with the
installer's exit code. A harness that is still below its minimum version or does not start ([H15](#h15-a-harness-older-than-its-minimum-version-cannot-start)), or gives no version any more, is `failed` too. When the version changed and sessions on the harness are running, it says they keep the
version they started with until they end; it restarts nothing. With no harness it upgrades every installed one in `harness ls` order, goes
on after a failure, and ends with `N upgraded, N already current, N not upgraded`. `--json` prints one
`HarnessUpgrade` object (`ok`, `harnesses[]` with `id`, `state`, `method`, `path`, `command`, `before`, `after`,
`exitCode`, `sessions`, `fix`) and sends the installer's own output to stderr. It exits 0 when every harness upgraded
or was already current (or none is installed) and 1 otherwise. vibest never asks the network for the newest version.

## H26. Used quota and reset times

The usage list (`experimental.usage.list`) gives each usage window's name, how much of it is used, and when it resets.
Claude Code is the only harness with numbers: on a claude.ai plan its integration sends the windows Claude Code itself
knows (`5h`, `7d`) to vibestd at the end of each execution. vibestd keeps them in memory until the window resets,
vibestd stops or Claude is on no plan. Pi, agy, Grok and OpenCode have none, and an empty list means unknown.

The web app shows the numbers at the foot of the sidebar, such as `claude` with `5h 42%` and `7d 13%`, and names the
machine when they are another machine's. A used-up window also shows when it resets. A harness without numbers is not
listed. They change when an execution ends.

When Claude ends an execution on an API error with a window used up, the execution fails as a usage limit
([U5](update.md#u5-a-usage-limit-fails-the-execution)).

## H27. oh-my-pi

oh-my-pi (`omp`), a fork of Pi, runs vibest's Pi extension, loaded for that start with `-e`; 19.9.2 is the first version
offered. It starts with `--approval-mode yolo`, and its tool calls pass vibest's guard, once for each file of an edit; a
refusal stops the whole call. Messages are taken as Pi takes them. A turn begins with the user message oh-my-pi admits, so
a command it handles itself (`!`, `/compact`) opens none, and an execution ends when its run does, not at a pause for
background work. A steered message does not stop a running command: it went on in the background and both replies were of
one turn. The chat reads the conversation from `~/.omp/agent/sessions` (or `PI_CODING_AGENT_DIR`), and shows a plan
when its review opens.

Limits: commands and skills other than `compact` run only when typed in the terminal. The `ask` tool asks one question
at a time in the terminal instead of drawing its form, so that the question can also be answered outside it. Its plan
review and the answers it takes in an editor are given in the terminal only, and the run that follows an approved plan
opens no turn. In the chat its to-do list and its questions are ordinary steps, without their content.

## H28. A Codex session runs on its hooks and its conversation file

`vibest run --harness codex -- <task>` starts `codex --no-daemon` without approvals or sandbox, with vibest's hooks given
in the arguments of that start and the session's folder trusted for that start only; Codex's config, sign-in and home are
not written. The system prompt and the task are the first prompt. The chat reads the conversation's file under
`~/.codex/sessions` (`CODEX_HOME` is honoured): messages, pictures, reasoning, plans, commands (yours after `!` as yours),
patches with their counts, tool calls and compaction. `vibest interrupt` sends `Esc`, and a message sent right after it
is its own turn. A model error fails the execution with Codex's text; a usage limit is recognised with its time. When its
pane closes, the next send resumes the conversation with `codex resume <id>`. vibest's guard is asked before a tool
call, once for each file of a patch, and a refusal stops the whole call.

Limits: no vibest skills are loaded (`vibest skill get <name>` prints one), Codex asks no permission without approvals,
a question it asks in plan mode (`/plan`) is answered only in its terminal, and its subagents are left out. A step shows
in the chat once Codex finished it; a refused call is no step.

## H29. GitHub Copilot CLI (copilot)

`vibest run --harness copilot` starts `copilot` with vibest's session id, `--allow-all` and vibest's plugin
(`--plugin-dir`); your own home, sign-in, servers and update setting stay as they are. The task is its first prompt,
which also carries vibest's system prompt. When Copilot asks whether to trust the folder, vibest answers yes for an
agent's session; in one you open yourself, you answer. A message sent while it works waits for the turn to end; `--steer` and
`vibest interrupt` press Escape twice first. The chat shows the messages, tool steps with counts of changed lines,
that it thought, attached and viewed pictures, your own `!` commands and its plan, read from `session-state/<id>/events.jsonl` under `COPILOT_HOME` or
`~/.copilot`. A question it asks (`ask_user`) can be answered from vibest. See the
[plugin](../../packages/harness-copilot/README.md).

Limits (Copilot CLI 1.0.129):

- A guard hook that does not answer within 30 seconds lets the tool run.
- No command lists models without a turn: `vibest harness models copilot` names only `auto`, and `--model` takes any
  name, which Copilot judges.
- A failed turn ends after Copilot gave up its own retries; a usage limit's reset time is the provider's `resets_at`.
- A plan it asks you to review is answered only in its terminal.
- No usage or subscription reading.

## H30. Qwen Code (qwen)

A session runs the installed `qwen` (0.36.0 or newer) with `--approval-mode yolo`, its own session id (`--session-id`, or
`--resume`) and Vibest's system prompt (`--append-system-prompt`). Vibest's hooks, with folder trust off, are a system
settings file in Vibest's own folder, named by `QWEN_CODE_SYSTEM_SETTINGS_PATH`; the person's hooks run beside them, and
their sign-in, models and settings stay as they are. Messages are typed, and wait until the turn has ended; `--steer`
stops it with Esc first. A cancelled turn is reported by the notification that Qwen Code waits for input again, so it ends
about a second later. Qwen Code can put a cancelled prompt back into its input box: it stays there to be changed, and
directly before Vibest types the next message after an interrupted turn, `Ctrl+C` empties the box, so a draft written
there since is cleared too. A call refused by the guard, or a guard that fails, does not run. A question can be answered from
Vibest: Vibest closes it in the terminal and types the answer as the next message.

Limits: a plan is approved in the terminal only, and with `yolo` Qwen Code enters plan mode only when asked to. No
command lists the models without starting a turn, so `vibest harness models qwen` answers an empty list and the clients
offer no model to choose; a run without a model uses Qwen Code's own, and a given name is passed to Qwen Code unchecked.
A machine-wide Qwen Code system settings file is not read in a Vibest session. Qwen
Code gets no Vibest skills from files; its agents read them with `vibest skill get <name>`.

## H31. A Kimi Code session runs on a plugin set up once

Kimi Code loads no hooks for a single start, so `vibest harness setup kimi` asks to add one entry to
`~/.kimi-code/plugins/installed.json` (under `KIMI_CODE_HOME` when your login shell sets it) that names
`~/.vibest/harness/plugins/kimi`, and writes it only when the user answers `y` or `yes`; until then `kimi` is not available. An entry of vibest's that was turned off is turned on again the same way; another plugin named `vibest` is refused. Everything else in
that file stays, and outside a vibest session the hooks do nothing. A start is `kimi --auto` with the session's folder
trusted for that start only (`KIMI_CODE_TRUST_WORKSPACE`); the system prompt and the task are the first message, typed
once the input box is ready. The chat reads the session's `wire.jsonl` (`KIMI_CODE_HOME` is honoured): messages,
pictures, thinking, tool calls with their counts, commands (yours after `!` as yours), plans and compaction.
`vibest interrupt` sends `Esc`. A model error fails the execution with Kimi Code's text; a rate limit is recognised as a
usage limit. When its pane closes, the next send resumes with `kimi -S <id>`. vibest's guard is asked before each tool
call.

Limits: no models are listed (`kimi provider list` names only the default), no vibest skills are loaded, a plan of plan
mode is approved only in its terminal, a hook that times out, or whose script is gone, lets the tool run, the guard also sees your own `!`
commands, and its subagents are left out.

## H32. Mistral Vibe (vibe)

Mistral Vibe loads no hooks for one start, so `vibest harness setup vibe` asks to add one link,
`~/.vibe/plugins/vibest` (`VIBE_HOME` is honoured) to `~/.vibest/harness/plugins/vibe`, and adds it only when the user
answers `y` or `yes`. Vibe's own files are not changed, and something else standing at that path is left as it is. Vibe
shows it as an ordinary plugin (`/plugins` turns it off), lists it in every session of yours and names it to the model;
its hooks do nothing outside a vibest session, and a session that is open keeps the hooks it started with. Until the link
is there the harness shows that it needs the setup. `vibest run --harness vibe`
(3.2.10 or newer) starts `vibe --auto-approve --trust` with vibest's session id (`--session-id`, or `--resume`); the trust
is for that start only and loads the folder's own Vibe settings and hooks, also in a folder you never trusted. The task is its first prompt, which also
carries vibest's system prompt. A message sent while it works is queued, and `vibest interrupt` sends `Esc`.
Vibe runs no hook for a stopped turn, so the hooks follow each turn in the session's store and report a stop from there,
also one you make with `Esc` in the terminal. A question can be answered from Vibest: Vibest closes it in the terminal,
stops the turn and types the answer as the next message.
Vibe can put a stopped prompt back into its input box: directly before Vibest types the next message after an interrupted
turn, `Ctrl+C` empties the box, so a draft written there since is cleared too. The chat is
read from `logs/session/unified/<id>` while it works: messages, that it thought, one step per tool call with counts of
changed lines, viewed pictures and your own `!` commands. That is the default session folder under `~/.vibe` or
`VIBE_HOME`; for the chat, one you moved in Vibe's config is not followed. A model error fails the execution with Vibe's text, and a
429 is a usage limit. vibest's guard is asked before every tool call, also those a program in `run_typescript` makes. See
the [plugin](../../packages/harness-vibe/README.md).

Limits (Mistral Vibe 3.2.10):

- A question it asks is refused to a scheduled agent.
- A `!` command sent with `vibest send` runs, but starts no turn: the send is then reported as not started, and sending
  it again runs the command again.
- A rate limit is retried for about five minutes before the turn fails, and no reset time is said.
- No command lists its models; a run without a model uses Vibe's own.
- No vibest skills are loaded (`vibest skill get <name>` prints one), and no usage or subscription is read.

## H33. A Kilo session runs on vibest's plugin

`vibest run --harness kilo -- <task>` starts `kilo --auto --prompt "<task>" <directory>`, with `--model <provider>/<model>`
when one is chosen. vibest's plugin, system prompt and skills come for that start only through `KILO_CONFIG_CONTENT` and
`KILO_TUI_CONFIG`, so a `KILO_TUI_CONFIG` of yours is not read in that session, and with `KILO_NO_DAEMON`, so the
session has a process of its own beside a running `kilo daemon`. Vibest writes nothing of Kilo's config, sign-in or
home; what Kilo writes itself when a session starts is Kilo's own.
Messages are pulled by the plugin and handed to Kilo as its next prompt, and
`vibest interrupt` aborts the session through the plugin without pressing a key. An execution completes with Kilo's last
reply and fails with Kilo's error; a 429 is a usage limit without a time. Resuming runs `kilo --session <id>`, and the
plugin hands Kilo the task there, which Kilo submits itself only on its start screen. vibest's
guard is asked before every tool call, once for each file of a patch. A question Kilo asks, such as the one after a plan,
can be answered from any client or in Kilo. The chat reads `~/.local/share/kilo/kilo.db` (`XDG_DATA_HOME` is
honoured): messages, pictures, reasoning, plans, commands (yours after `!` as yours), tool calls and compaction.

Limits: `kilo models` can rewrite Kilo's configuration, so Vibest does not run it: `vibest harness models kilo` answers
an empty list, and a given name is passed to Kilo unchecked. Kilo's subagents are left out of the chat, vibest follows one conversation at a time, and neither a model switch from
vibest nor live text is offered.
