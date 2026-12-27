# The desktop client

What the native macOS client (`packages/desktop`) does, by part of the window. Each part says what a person can do there
and when it counts as working. The live terminal is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app). The app
works with vibest 0.0.6 or later; how it is built and tried is in its [README](../../packages/desktop/README.md).

## Window

One window: the sidebar, the open project's tabs with what is in them, and the project's panel. The sidebar and the
panel hide, the panel can fill the window, and a drag changes their widths. In a narrow window first the sidebar gives
way, then the conversation and the panel, and every button stays inside. Closing the window hides it and quitting ends
the app; both leave every terminal and agent running. The next start shows the same page, tabs, splits and widths.

The app has no shortcuts of its own, and none can be set. The keys that every Mac app has work here too: copy, paste and
select all, hide, minimize and quit, and `cmd-,` for the settings. In a terminal `alt` and `cmd` with the arrows and
backspace move and delete by word and line, and `ctrl-v` pastes a picture; every other key goes to its program. Enter,
Escape, Tab and the arrows work inside an open list, menu, form or field.

Everything else is done by pointer, and what has no button is in the menu bar: another tab, project or agent, what needs
you next, finding in a terminal or a file, and the zoom, which makes everything larger or smaller, the text of the
terminals too. An item that does nothing where you are is grey. A question that would lose something asks first.

Two lists open over the window from the menu bar, and Escape closes them. Command palette, in the menu View, finds a
command by its name and runs it, and leaves out those that do nothing where you are. Go to…, in the menu Window, goes to a
project, a session or an open terminal by its name, those that need you first. Below the running agents, Earlier lists
agents that ended across all projects, most recently active first. Search by agent or project name. Each row shows the
agent, its project, the environment it ran in and when it was last active. Archived agents stay out of both lists.
The client asks each environment for Earlier without downloading its archived agents.

Without a vibestd the window says so and offers to start it. When the connection drops, what was read stays, and the
window catches up by itself.

## Sidebar

Every project once, merged across the environments it is in, with its status, and each environment that needs something: one
that needs a login offers the command. A project under the pointer shows a card with its environments, folders and agents,
and a button that opens its start page. Pressing a project or a pull request’s Changes dismisses its card until the
pointer leaves and comes back.

The button beside the heading asks for a folder and makes it a project here, which then opens. The menu of a
project starts a session in it, copies its path, opens it in the Finder, closes the tabs that can be closed, gives it a
colour, or archives it in every environment it is in. With live sessions it asks first, and archives them too after a yes.

## Tabs and splits

The sessions a person started and the terminals of the open project, each in a tab; those that do not fit are counted
and in a list. A tab shows its agent's status, its name and the environment it is in, and says why it cannot be shown. It is
moved by a drag, renamed, put away and brought back. Closing a terminal asks first while a program runs in it. A session
is stopped from the menu of its tab, which names the agents that stop with it; the tab of one that ended stays until it
is closed. Archiving a session from the menu of its tab, pane or Agents row asks first, saying that it ends for good
while its messages stay readable, its branch is kept and unsaved files are saved in Git for 90 days before removal;
helpers it started keep running, waiting messages ask once more before dropping them, a kept worktree is noted with its
path, and the archived session leaves the lists and tabs.

The plus button beside the tabs offers a terminal and the harnesses, in each environment of the project, and opens what is
chosen in a new tab. "Start with a task…" there, and "New session" in the menu File, open the start page instead: it
takes a task, with files and pictures as in a conversation, and starts a session with the harness, the role, the model,
in the environment and in the project chosen there. A role that names a harness and a model brings them along. A draft stays
with its project, and a refusal says why. "Start an agent" on an issue, a pull request or a branch opens it with the
task written, and the tab takes that name; a session started from an issue is linked to it.

The menu of a tab, the line over a pane and the menu File split a tab to the right or down, with a new terminal or an
agent. The splits are resized, swapped, zoomed and closed by pointer. The line over a pane names its program, folder,
branch and status.

A helper, an agent that another agent started, has no tab of its own: a click on it in the panel opens a look at its
terminal over the page. From there it is stopped, or kept as a tab or beside the conversation, and later sent back.
This is also so for one that an agent in another environment started, where both environments have the project; an environment with an
older vibestd does not say it, and the helper then has a tab as if you had started it. Stopping an agent stops the
helpers in its own environment with it, and not those in others.

“Hand off…” in the menu of an agent card or session tab offers the programs in that session’s environment and the models
they list. Unavailable programs say why and cannot be picked, including when their models could not be listed or all
reported accounts are signed out, unreadable or at their usage limit. Programs that do not report accounts can still be
picked. Going back from models reuses the lists until the chooser closes. Confirmation warns if a turn will be cut off.
The session and its folder stay the same. A helper switches when its replacement is ready; moving a root session stops
its old program before starting the new one ([S72](sessions.md#s72-handing-a-session-to-another-harness)). Both go on
with the session's task, messages and replies so far.
A handoff shows its progress and the service’s answer, including the reason for any refusal.
When the service reports a usage limit during a turn, the failure in the conversation, Overview and Agents offers the
same choice and shows the local reset time when known. A failure summary alone is not a limit report.
Beside it, "Go on at the reset" makes a one-time automation that sends the agent one message a minute after that time.
The line then says when the agent goes on, and "Don't go on" removes the automation.

## Conversation

"Terminal | Chat" over an agent's pane, one button in a narrow pane, shows its conversation instead of its terminal, for
every harness and also while it works; the pane keeps to it after a restart. It goes back to the first message. A turn
that is done folds to one line, "2m · 6 steps", above its answer, which is all the agent said after its last step; a
click opens the steps. A step is one line: what it did, the lines an edit changed, whether it failed, and its time from
one second on. Its output and what the agent thought are in the terminal. Only a question, a plan and a list of to-dos
open. Where the agent asked you something, the line says what you chose instead of the number of steps, "2m · On the
invoice", for the programs that write it down. A turn that failed says why, also one that left nothing else, as a
`/compact` with nothing to compact. An answer and its code can be copied. The last pictures of a turn stay
with the answer, those of its steps stand under them, and small in one row under the line the steps are folded into; "+12"
at its end opens the steps. A picture that the agent names in its words, as `![The page](docs/page.png)`, shows there when
it is a file of its folder, and is a link when it is not. A click shows a picture over the window.
Text appears while Claude Code, Pi and OpenCode write it. A conversation with nothing to show says why: Vibest cannot
read the record, or the environment is away. When its Vibest is too old for the chat, the pane says instead of the field that
"Chat needs a newer Vibest on studio." and has a button to the terminal, which goes on working.

What an agent asks is a card above the field: a permission, a question or a plan, with the answers the agent offers. As
long as it is open, the field takes the answer in one's own words; what stood in it before stays a message, as does one
that is taken back. Each question keeps its own words, and they take the place of its one choice. Words that did not get
through are still in the field. The card goes away when it was answered in the terminal first. A question that only its terminal can take says "Grok waits for you in its
terminal".

While the helpers of a main agent work or need you, or one of its to-dos is open, a quiet line above the field says so:
"3 helpers · 2 working · 1 needs you", "Run the tests · 2 of 5". A click opens Agents, or the step that has the list. A
question of the agent itself stands there first.

The field takes words, and files and pictures from its button, a drop anywhere on the conversation or a paste, 25 MB for
one message. Its button and Escape stop the agent; what you wrote and it has not taken yet goes back into the field
first. A message of yours that the agent has not taken yet stands over the field: it is sent now, or taken back into the
field with its files, as is one that was not delivered. The last three stand there; older ones and what agents and Vibest
sent are one quiet line above them, "18 messages waiting", which opens. One sent now waits for the next step of the turn,
so for the end of a long answer; Grok Build stops its answer for it. A menu in the field changes the model and the
effort, and says when the harness keeps that for later sessions. The ring under it says how full the context is, from
the first message on. What a harness does not say or cannot change is not there for it. Words that were not sent are
there again after a restart, on the start page too, with the harness, the role and the model chosen there; files are not.

An "@" lists the files of the folder the agent works in, by the letters after it, and writes the path of the chosen one
into the message.

A slash at the start of the field lists the commands and skills of the harness, by the letters after it: the arrows
choose one, Enter or Tab writes it into the field, and Enter sends it as any message: it waits its turn, can be taken
back, and says why when it did not work. One that works only in the terminal says so in the list and cannot be chosen.

## Panel

The open project's pages, each in a tab. The plus button opens one that is closed. A tab closes with its button or from
its menu; a drag moves it. Each project keeps its own tabs. In full screen the tabs stand over the whole page, with one
that leads back to the conversation.

Overview says who waits for you, what is ready, and what is changed on the branch. A click goes to the agent, or to its
item in Attention.

Agents lists the helpers under the open conversation, those that wait for you first, then the pinned ones. Beside a
plain terminal it keeps the helpers of the last conversation shown in this project. Expand
Earlier to see the project's last twenty agents that ended. Search by name across all of them, or choose Show more for
the next twenty. From here or Go to…, opening an agent that ended opens Chat without restarting it. Chat shows the
earlier messages or says why it cannot read them. Sending a message resumes the same session.

Issues shows the board or the list, finds an issue by its words, makes a new one from a title, and changes its status
and title; the chips on a card lead to its sessions, files, pull requests and links. Notes shows the project's `notes.md`.

## Files, Library and Changes

Files shows the folder of the open conversation or terminal, in its environment, with git's marks. A click shows a file and
a second one keeps it in a tab: code with colours, numbers and find, Markdown as a document or as its source, and
pictures. It follows the disk and finds files by name or by the words in them. Content search skips ignored files in a
repository, groups matching lines by file, and asks for a narrower search after the first 100 lines. A new query replaces
the old one. A click opens the matching line, showing Markdown as source. When the file changes, the mark follows the
matching text without scrolling the page and disappears if the match is gone. On this Mac the file menu opens a file in
its default app, reveals it in the Finder or opens it in an installed editor at the line in view. The last editor chosen in
this window comes first. A drag puts a file into a terminal or the Finder. Library shows the files that agents and people
keep in the project's folder of vibest, the newest five on top.

Changes shows what is staged, unstaged and committed on a branch or in a worktree, and follows the terminal that has the
keyboard. The files stand beside the change, as in Files: a drag on the edge makes their list wider, and a button hides
it. Long lines wrap here and in a pull request. When the pane is too narrow for code beside the line numbers, a scroll
bar shows how far the lines go to the right. A change shows its lines with colours, hidden ones open with a click, and a
file can be marked as seen. A picture shows as it is now. What is staged is committed with a message. Comments on lines
go in one message to the agent whose changes are open. When git refuses something, the page says what git said.

A second button has the agent of the changes finish them, with its own texts: "Commit, push and open a pull request", and
"Commit and push" once the branch has one. Without changes it says "Push and open a pull request" or "Push", and shows the
pull request when that has everything. What it says goes into the agent's conversation as your message. Without an agent
there, the page of a new one opens with it. A repository without a remote has no such button.

## Pull requests

The project's pull requests on GitHub in groups, with their checks and review, read with the person's own `gh`; without
it, or without a sign-in, the page says what to run. Open starts expanded. Each project keeps the groups you fold or
expand while the window is open. A pull request opens in a tab of its own with its description, changes, commits, checks
and reviews.

Under its branches stands the one next step. "Ready for review" ends a draft. "Fix the failing checks" and "Resolve the
conflicts" ask the agent that works on its branch, or a new one, with the names of the checks and the link. "Address the
review" does so when a reviewer requested changes. "Follow until merged" beside it asks the same agent to watch the
checks, conflicts and reviews with an automation until the pull request is merged or closed, to repair what it can and to
tell you what it cannot; while that automation is active the page says "Followed until merged". "Merge" asks once, and
merges as the repository allows: as one commit if it may, else with a merge commit, else by rebase. While it has to wait,
for its checks or a review, the page says so. When GitHub refuses, the page says what GitHub said.

## Attention and Automation

Attention lists every open item of every project and every agent that waits for you in its terminal, the newest first,
and beside the list the chosen one. An agent you started waits when it asks you something and when it failed, a helper
only while it asks. The number beside Attention in the sidebar stands on the icon in the Dock too. For an agent the
chosen one says what it asks and has a button that opens it, and it goes as soon as it is answered. For an item it is
its issue, which a click opens, the session that asks and its form. The field and the buttons that a form ends with stay
in sight while its text scrolls. A button that still lacks something says what when it is pressed. An answer sent there
resolves the item. One that is closed elsewhere while you fill it in says so, and stays with what you wrote until you go
to another or leave the page. An item of a disconnected environment stays, and takes no answer. Automation lists every
automation with its next run, and one can be paused, resumed or run at once.

When a session you started finishes or needs you while you look at something else, a message says so, with a sound, and
a click goes there. It never lies over what you answer or write with: the answer on Attention, the field of a
conversation, the buttons under the changes. A helper is announced only when it asks you something: that it finished
or failed goes to the agent that started it.

## Settings

Look: light, dark or as the system is, themes, fonts, sizes and spacing, and which Option key is Alt in a terminal.
Alerts: whether the messages sound, and with what. Environments: add one by its address, a host of the ssh settings or an
invite code, remove it, log in, and update vibest there or herdr-core here.

These settings are the client's own: files in `desktop` of the vibest home, which a person can edit. A change in an
editor shows at once, and a file with a mistake is named and left as it is.
