# Opening sessions with `vibest`

`vibest` in a project starts a new root session in this terminal: a session no other session started, which starts
other sessions and gets the messages they send. A project has as many root sessions as were started, and
`vibest --continue` or `vibest --resume <id>` opens an earlier one again. Each capability below says what it is and when
it counts as working.

## S10. Starting a root session

`vibest` in a project starts a new root session with a new conversation, prints its id (`session <id>`), and `vibest ls`
lists it; in a git repository or a plain folder that is no Project yet, it records the Project first, one of the few calls that do (P14, [P17](project.md#p17-a-folder-that-is-not-a-git-repository)).
From a plain terminal, in any subdirectory, it opens the session in a pane at the Project's directory (the parent
workspace; in a linked worktree see [S14](project.md#s14-several-repositories)), with a system prompt, handed to the harness as text, that names the Project folder. Passing `--detach` (`-d`) always opens it in a new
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

`session.launch` also takes `title`, the name of the new session (without it the first words of `prompt`, and without
both `Vibest/<folder>`), and `files` from the person, in the form and size of
[S95](sessions.md#s95-files-with-a-message-and-taking-a-message-back): the first prompt names them, or is only them when
no prompt is given. When they cannot be written, no session starts. A reopened session keeps its name and gets the files
with the message.

## S84. Reopening a session: `vibest --continue` and `vibest --resume <id>`

`vibest --resume <id>` (a full id or a unique prefix, as `vibest ls --stopped` lists them) opens that session in this
terminal: any unarchived session of this project in this environment, a root session or one another session started.
`vibest --continue` opens the root session of this project that a person most recently opened in a terminal (with
`vibest`, `--continue` or `--resume`); a root session a message woke in a new terminal does not count. Both print the id
they open. An exited or stopped session resumes its harness conversation; `--harness` naming another harness hands
the session over to it: it gets the task, the messages and the replies so far, as after `vibest handoff`
([S72](sessions.md#s72-handing-a-session-to-another-harness)), and starts on them at once. One that runs in another terminal is offered to be moved here (Move or Cancel)
on an interactive terminal, and moving it closes the other terminal; without an interactive terminal it is refused,
naming where it runs. Once the old program is being stopped, the move runs to its end, also when whoever asked for it is
gone; before that it can be given up. A reopened session keeps the agent it started with, and `--agent` naming another is refused.
Refused, opening nothing, with a message that says what to type: `--continue` together with `--resume`, `--resume`
without an id, an id that names no session of this project in this environment, an archived session, and `--continue` in a
project with no root session. The start page of a project in the Herdr layout lists under "Earlier" the five root
conversations of the project whose last turn ended most recently among those that have ended and are not archived, and
pressing one reopens it in place, as `--resume` does. It counts as working when a root session whose pane closed is
reopened by an id prefix with its earlier conversation, `--continue` opens it after a newer root session was woken by a
message, and each refusal above opens nothing.

## S69. The first run asks only what it needs

A newcomer installs vibest and runs `vibest` in a project. Each value is looked at on its own: bare `vibest` asks for a
runtime or a harness only when this run needs it and nothing supplies it, and saves the choice in `vibest.json` without a
separate confirm. A missing `vibest.json` means no value is set, the first saved choice creates it, and nothing records
that a first run happened. A file with comments is left as it is, saying what to add.

Without `--harness` and without a saved `defaultVibestHarness`, it first looks whether any harness can start. When none can,
it reads the login shell's `PATH` once more ([H8](harnesses.md#h8-every-shipped-harness-is-loaded)), so one installed since vibestd started is found. When there is still none, it asks and
installs nothing and fails with the install command of each harness, or, for a harness that is too old, the command that updates it ([H15](harnesses.md#h15-a-harness-older-than-its-minimum-version-cannot-start)).
When the harness it would open, saved as `defaultVibestHarness` or named with `--harness`, is not installed, a new session fails with that harness's install command alone. That comes before any question, except that the agent is still asked for when the saved harness is gone and another one can start, because an agent may bring its own harness. A harness that is too old or does not start is refused after the questions ([H15](harnesses.md#h15-a-harness-older-than-its-minimum-version-cannot-start)).

**Runtime.** On an interactive terminal outside any runtime's terminal, without `--runtime`, it uses `defaultVibestRuntime`
when that runtime is available; otherwise it looks for runtimes. When it finds none, it asks:

> vibest opens agents in terminals of herdr-core, which is not installed. Install it now? [Y/n]

The installer needs `curl`: on a computer without it, vibest says to install `curl` and does not ask.

After Enter, vibest prints `Installing herdr-core…` on its own line before downloading the installer. It then installs
and starts herdr-core (`hc`). On success vibest prints `herdr-core is installed and running.` with a hint on the same
line if `hc` is not on `PATH`. If the installer or `hc server start` fails, vibest shows its full output instead.

When vibest finds one runtime it takes it (`defaultVibestRuntime: hc (herdr-core, the only one found)`); several are offered as a numbered list
(`defaultVibestRuntime (where agent terminals open):`) in detection order (`hc (herdr-core, current terminal)` first), and the choice is saved as `defaultVibestRuntime`. herdr-core is started with
`hc server start` when it is installed but stopped, and the session's terminal is attached into this terminal with `hc attach`.

**Harness.** vibestd decides it (H6), so the CLI sends the start without one; when vibestd answers that no harness was chosen,
nothing was opened, and on an interactive terminal, inside a runtime's terminal or not, the CLI takes the only usable
harness (`defaultVibestHarness: claude (the only one found)`) or asks among several (`Which coding agent should vibest open? (saved as defaultVibestHarness)`), saves it and starts
again with it. A harness that needs a change outside vibest first is listed as `(needs setup)`; choosing it shows and
asks that change as `vibest harness setup <harness>` does, for that harness only, and declining it starts and saves nothing.

**Agent.** A new session without `--agent` runs as `defaultVibestAgent` without asking. While that is not set, every bare
`vibest` that starts a new session on an interactive terminal asks `Agent for this session:`, in the first run too. The list shows the agent
definitions (`vibest agent ls`, with descriptions): `coordinator` first and preselected, so Enter starts it, then `general`, then the
others. The pick is not saved. The question comes after the runtime and before the harness, because an agent's definition can name its
harness. A `defaultVibestAgent` that names no agent fails the start with the known agents listed. Without a terminal and with nothing set the session
runs as `coordinator`; a reopened one (`--resume`, `--continue`) keeps its own agent.

The same holds wherever a person opens a session, also with **+** in a client: the agent picked on the spot, else
`defaultVibestAgent`, else `coordinator`. That last one stands in the built-in plugin `vibest.agent`, and a plugin can change
the choice. A session started with `vibest run` is `general` when none is named ([S42](sessions.md#s42-agent-definitions)).
The start page of the Herdr layout has a role button beside the one for the coding agent: it shows the default
(`defaultVibestAgent`, else `coordinator`), which a plugin can still change, or the role picked. A click lists every agent
definition with its description. The pick holds for that session and is not saved.

Without an interactive terminal nothing is asked: a start without a runtime fails naming `--runtime` and `vibest config set defaultVibestRuntime <runtime>`,
and one without a harness fails naming `--harness` and `vibest config set defaultVibestHarness <harness>` (CFG3). It counts as working
when a first run with one usable harness and one runtime asks only for the agent, `vibest.json` keeps its other keys, the second bare
`vibest` asks only for the agent again, and with `defaultVibestAgent` set it asks nothing.

## S99. The first start in the Herdr app

In the Herdr app with vibest's layout, a small window "Welcome to Vibest" opens by itself while this Vibest never had a
conversation; stopped and archived ones count. It asks for a folder and a coding agent and fills in what is known: the
project used last, and the first coding agent that is ready. **Start** adds the folder as a project if it is none, then
opens its first conversation, empty, with that coding agent. Nothing is added or started before that. A line under the
folder recommends a Git repository while no folder is chosen or the chosen one is none; Start works with it. A coding
agent that needs an update or a setup has a button for it. The × and Escape close the window, and it comes again at the next start
of the app until there was a conversation. It also closes by itself once a conversation is running, also one
started in a terminal. Nothing is stored about it.

When vibestd does not run, the window first offers **Start Vibest**; when `vibest` is not installed, it shows the line
to give to a coding agent. Both go on by themselves once vibestd answers. When it does not answer in 15 seconds after its
start, the window says "Couldn't start Vibest" and offers the button again; when it does not match the layout, the window closes and the
middle says so. vibestd cannot be asked before it answers, so a person who
opened a project in this layout before gets no window.

While no terminal is open, the middle says the same: Vibest is not running or not installed, or which folder to work in
when there is no project. A terminal, Attention and Automation hide that page: the note beside Projects stays then, and
a click on it leads there. What was chosen stays chosen, and the window shows it again once vibestd answers. vibestd is
not started by itself. While it cannot be reached, the rows stay, dimmed, with no
state of their agents; a restart that takes a few seconds changes nothing but the note.
With projects and none open, the last used one opens. A project whose panel was never used and
that has no conversation starts with the panel on Agents. It counts as working when a new person gets from an empty
computer to an open conversation with a folder, a coding agent and Start.
