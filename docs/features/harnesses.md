# Harnesses and models

The coding agents (harnesses) vibest runs: Claude, Pi, Cursor, Antigravity (agy), Grok Build (grok) and goose all come with vibest. Each capability below says what it is and when it
counts as working.

## H1. Listing harnesses

`vibest harness ls` shows one entry per loaded harness (Claude, Pi, Cursor, agy, grok and goose) with its binary, whether it can start, and its
default model. A harness whose CLI is missing says so. `--machine <name>` lists another machine's harnesses (see
[machines.md](machines.md) M9). The list is the whole machine's; the default model is the harness's global default, which a repository's
own harness settings may change in its project, and vibest does not read them.

## H2. Listing models

`vibest harness models <harness>` and `vibest harness models` list a non-empty set of models for each installed harness; a
harness that is not installed is left out.

## H3. Doctor

`vibest doctor` groups what it checks (coding agents, herdr, vibestd, plugins), puts a line saying how to fix each
problem under it, and ends with a verdict: one line per harness, and a herdr line for each harness that can run. Each
runtime shows its name and version (`herdr 0.9.5`, `herdr-core 0.1.22`). When one runtime is online with nothing failing,
a runtime that is not installed or not started is a note, not a problem, so a machine with only one of them is
`Ready.`; with none online, each is a problem.

## H4. Cursor probes on a home without a login keychain

On macOS, vibest never starts Cursor to discover models or read its usage when the home has no login keychain, and it
does not carry SSH session settings into a home it switches to.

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

Claude, Pi, Cursor, agy, grok and goose are loaded without any line in `~/.vibest/vibest.json`, and `vibest harness ls` lists
each. Whether this machine can start one is checked only when it is asked for: a harness whose binary is not on
`PATH` is listed as unavailable saying so, and vibestd starts as usual. `"-vibest.harness-cursor"` (or another
`-vibest.harness-<id>`) in `plugins` removes one.

## H9. Antigravity (agy)

`agy` appears in `vibest harness ls` and its models in `vibest harness models`, read from the agy CLI without a model turn.
The subscription list has no agy data: vibest runs no background usage probe for agy, because agy's print mode starts
an interactive OAuth in the browser when it is signed out. vibest never reads agy's own config or credential files and never
signs in.
The definition's `binary` can be pointed at a wrapper such as `agyx` by a plugin of the user's own; nothing assumes it is
named `agy`.

## H10. An agy session runs on its reports

`vibest run agy -- <task>` starts agy with the task after the system prompt; the session records agy's conversation id from
its `SessionStart`, and the execution completes at agy's `Stop` (no reply text: `vibest peek` shows the answer). A
`vibest send` while it is idle is the next execution. When its pane closes, the next send resumes the same conversation
with `agy --conversation`.

## H11. agy runs on herdr-core

On herdr-core, which has no state for agy, a session vibest starts takes its first message in its launch argv (`agy
--prompt-interactive`) and completes it at `Stop`; a message sent when it is idle again is typed and completes; after
its terminal is gone, a message resumes the same conversation with that message in the argv.

## H12. An agy entry session takes messages

With agy as the entry session (`vibest --harness agy`) on herdr, a message sent while it is idle is typed into agy and
completes as an execution of the entry session. A draft the user left in its input box is cleared before a message is
typed, and the message arrives alone. A prompt the user types in the pane opens an execution at agy's first model call;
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

A harness definition may declare a minimum version (`version.min`; claude 2.1.316, agy 1.5.20, goose 1.56.0). vibestd reads the
installed version from the harness's `--version` output (at most 3 seconds; a version at or above the minimum is kept, an older or unreadable one is read again next time, so an update behind a shim is seen); a
harness below its minimum shows unavailable in `vibest harness ls` and `vibest doctor` as
`<id> <installed> is too old (requires >= <min>). Run <update command>` (or `Update <id> yourself` when the harness
names no update command), and a session on it does not start. A version that cannot be read does not block.
`vibest harness ls` shows `version` and `minVersion`.

## H16. Grok Build (grok)

`grok` appears in `vibest harness ls` and its models in `vibest harness models`, read from `grok models` without a model
turn. The subscription list has no grok data: vibest runs no background usage probe, because `grok usage` starts
grok's background service. vibest never reads grok's own config or credential files and never signs in.

## H17. A grok session runs on its reports

`vibest run grok -- <task>` starts `grok --no-leader -s <id> --trust --plugin-dir <vibest's grok plugin>` with the task after the
system prompt. The launch passes `--trust`, so grok asks nothing about a new worktree and records its trust in
`~/.grok/trusted_folders.toml` (as agy records its trust in its settings); nothing else in `~/.grok` changes. grok refuses
`--add-dir`, so no other folder is added to the session. grok loads only the hooks of vibest's plugin, not skills: a grok
agent reads vibest's skills with `vibest skill get <name>`. The execution completes at grok's `Stop` with its last reply, fails
at `StopFailure` naming the error, and is interrupted at a `StopCancelled` the user caused (`vibest interrupt` sends
`Ctrl+C`). A `vibest send` while it is idle is typed as the next execution after `Ctrl+A Ctrl+K` clears the draft (`Esc Esc` would open grok's rewind picker). When its
pane closes, the next send resumes the same grok harness session with `grok -r <id>`. A tool call vibest's guard refuses does not
run. Prompts and turn ends of grok's own subagents are not reported as the session's.

## H18. A harness without an end report runs on the runtime's state

A harness whose definition reports no execution end (no hooks) is started like any other, and `vibest run` says in one line that
the tool guard and reply collection are not available for it and that `vibest peek <id>` shows its answer. Its execution starts when
the runtime shows it working after its input was typed, and completes, with no reply text, when the runtime then shows it idle; a
runtime that shows it idle before any working ends nothing, and the execution ends `not_started` after the confirmation timeout.
`vibest interrupt` ends it `interrupted`. Such an execution never ends `failed` and a usage limit is not seen, because the runtime
reports no error state; one that works and goes idle entirely while vibestd is not running ends `not_started`.

## H22. goose (goose)

`goose` appears in `vibest harness ls` with its installed version and the minimum 1.56.0 (the first release that reports its
state as OSC 7501; update with `goose update`). Its models in `vibest harness models` are the model choices goose offers a new
session of its configured provider, read from `goose acp` without a model turn; the configured model is the default. vibest
never reads or writes goose's own config or credential files and never signs in (each listing leaves an empty ACP session in goose's
session store, which `goose session list` does not show); a goose with no provider configured lists
no models, so it cannot start, and `goose configure` (or its provider variables, for example `vibest run goose --env
GOOSE_PROVIDER=anthropic --env ANTHROPIC_HOST=…`) sets one up. `--model` is passed to goose for the session; a provider
is goose's own configured one, and any other lists no models. goose's first launch asks about anonymous usage data until it is
answered in `goose configure` (or `GOOSE_TELEMETRY_OFF=1` is set); vibest does not answer it.

## H23. A goose session runs on herdr-core's state

`vibest run goose -- <task>` starts `goose run -s -n <id> -t <system prompt and task>`: goose's interactive session, named with
an id vibest gives. Tools run without asking in goose's default `auto` mode; a goose configured to ask keeps asking (pass
`--env GOOSE_MODE=auto`), since goose has no option for it. It runs on the runtime's state (H18): the execution completes, with no
reply text, when goose's OSC 7501 report turns idle after working; `vibest peek <id>` shows the answer. A `vibest send` while it
is idle is typed as the next execution after `Ctrl+J Ctrl+C` clears the draft (`Ctrl+C` clears a non-empty input box,
`Ctrl+J` first makes it non-empty, because `Ctrl+C` on an empty box arms goose's exit). `vibest interrupt` sends `Ctrl+C`,
which stops a working goose. After its pane closes (`vibest stop`), the next send resumes the same conversation with `goose run
-s -r -n <id> -t <message>`. Ceiling, besides H18's: `vibest handoff` of a live session to goose does not start, because goose's
interactive session takes no launch without a first message. Not supported on herdr, which reads no OSC 7501 and has no screen
manifest for goose.

## H24. A goose session runs on Rex's state

On Rex, a goose session works as on herdr-core (H23): the run completes on goose's OSC 7501 idle, a send while idle is typed and
completes after a draft is cleared, `vibest interrupt` interrupts, and after `vibest stop` a send resumes the same conversation.
