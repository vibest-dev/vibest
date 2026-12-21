# Opening sessions with `vibest`

`vibest` in a project starts a new root session in this terminal: a session no other session started, which starts
other sessions and gets the messages they send. A project has as many root sessions as were started, and
`vibest --continue` or `vibest --resume <id>` opens an earlier one again. Each capability below says what it is and when
it counts as working.

## S10. Starting a root session

`vibest` in a project starts a new root session with a new conversation, prints its id (`session <id>`), and `vibest ls`
lists it; in a git repository that is no Project yet, it records the Project first, one of the few calls that do (P14).
From a plain terminal, in any subdirectory, it opens the session in a pane at the repository root (the parent
workspace), with a system prompt, handed to the harness as text, that names the Project folder. Passing `--detach` (`-d`) always opens it in a new
background pane without taking over or attaching to the current terminal, even inside an existing runtime terminal.
Taking over a runtime terminal without `--detach` requires an interactive TTY and is refused otherwise, hinting
`--detach`. Every bare `vibest` starts a new root session, also after an earlier one's pane closed; the earlier one
stays as it was, listed by `vibest ls` while it runs and by `vibest ls --stopped` once its harness exited, and a root
session that is not running is archived with `vibest archive <id>` like any other session.

## S90. A first prompt: `vibest -- <prompt>`

Text after `--` gives the new root session its first prompt, taken as `vibest run` takes its task: one argument, literal
text or `-` for stdin, empty refused; a word before `--` is an unknown command, as before. Every other bare `vibest`
flag applies as without it. `session.start.before` sees the text as `prompt` (empty without `--`), and the harness gets
the prompt as decided there the way a `vibest run` session gets its task, at launch (Pi and Claude as the prompt
argument, agy inside its first input with the system prompt), never typed into the pane afterwards; it is the session's
first execution, so the agent starts working at once. With `--continue` or `--resume <id>` the text is a message from
the user to the reopened session, queued as `vibest send` queues one and taken when its harness is ready. Only the
user gives a prompt: an agent session that passes one to `session.launch` or `session.claim` is refused (`Forbidden`),
since agents start work with `vibest run` and message a session with `vibest send`. It counts as
working when `vibest --harness pi --detach -- <prompt>` opens a root session that answers the prompt with nothing
typed into its pane.

## S84. Reopening a session: `vibest --continue` and `vibest --resume <id>`

`vibest --resume <id>` (a full id or a unique prefix, as `vibest ls --stopped` lists them) opens that session in this
terminal: any unarchived session of this project in this environment, a root session or one another session started.
`vibest --continue` opens the root session of this project that a person most recently opened in a terminal (with
`vibest`, `--continue` or `--resume`); a root session a message woke in a new terminal does not count. Both print the id
they open. An exited or stopped session resumes its harness conversation; `--harness` naming another harness starts a
new conversation in the same session. One that runs in another terminal is offered to be moved here (Move or Cancel)
on an interactive terminal, and moving it closes the other terminal; without an interactive terminal it is refused,
naming where it runs. A reopened session keeps the agent it started with, and `--agent` naming another is refused.
Refused, opening nothing, with a message that says what to type: `--continue` together with `--resume`, `--resume`
without an id, an id that names no session of this project in this environment, an archived session, and `--continue` in a
project with no root session. It counts as working when a root session whose pane closed is reopened by an id prefix
with its earlier conversation, `--continue` opens it after a newer root session was woken by a message, and each
refusal above opens nothing.

## S69. Starting from a plain terminal and `vibest onboard`

Bare `vibest` on an interactive terminal outside any runtime's terminal, without `--runtime`, uses `defaultVibestRuntime` from
`vibest.json` when that runtime is available; otherwise it looks for runtimes: none offers to install herdr-core (`hc`)
and starts it, one is taken (`Default runtime: herdr-core (the only one found)`), several are offered as a numbered list
in detection order (herdr-core first), and the choice is saved as `defaultVibestRuntime` without a separate confirm. herdr-core is started with `hc server start` when it is installed but stopped, and the
session's terminal is attached into this terminal with `hc attach`. `defaultVibestHarness` from `vibest.json` is the
lowest rung of the harness choice, wherever a harness is chosen (below `--harness`, a reopened session's harness and
an agent definition's harness, H6); the plain-terminal path asks for no harness and sends only `--harness` when given,
and a start that no rung gives a harness fails naming `--harness` and `vibest onboard`. Without a terminal and without `defaultVibestRuntime` it asks nothing and
fails as before, naming `vibest onboard`. Every bare `vibest` that starts a new session on an interactive terminal without
`--agent` shows the agent definitions (`vibest agent ls`, with descriptions) as a picker with `defaultVibestAgent`, else `general`,
preselected, so Enter starts it; the pick is not saved. With `--agent`, on a reopen (`--resume`, `--continue`) or without a
terminal there is no picker: the session runs as `--agent`, its own agent, or `defaultVibestAgent`, else `general`. `vibest onboard`
runs anywhere, outside a git repository too: under "Set your vibest defaults" it asks the agent (`general` preselected),
the harness and the runtime in that order, each preselecting the saved value, takes a harness or runtime without asking
when only one is usable, saves each choice as `defaultVibestAgent`, `defaultVibestHarness` and `defaultVibestRuntime` without a separate
confirm, and prints the saved defaults. When no harness can start it fails naming what to install, and when
`vibest.json` has comments it saves nothing and fails before asking, saying to make the file plain JSON or set
`defaultVibestAgent`, `defaultVibestHarness` and `defaultVibestRuntime` there. It counts as working when `vibest.json` keeps its other keys and a second bare
`vibest` asks only the agent picker.
