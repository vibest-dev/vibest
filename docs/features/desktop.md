# The desktop client

What the native macOS client (`packages/desktop`) does, by part of the window. Each part says what a person can do there
and when it counts as working. The live terminal is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app). The app
works with vibest 0.0.6 or later; how it is built and tried is in its [README](../../packages/desktop/README.md).

## Window

One window: the sidebar, the open project's tabs with what is in them, and the project's panel. The sidebar and the
panel hide, the panel can fill the window, and a drag changes their widths. In a narrow window first the sidebar gives
way, then the conversation and the panel, and every button stays inside. Closing the window hides it and quitting ends
the app; both leave every terminal and agent running. The next start shows the same page, tabs, splits and widths.

Keys work wherever the keyboard is, also in a terminal: `cmd-1` to `cmd-9` choose a tab, `ctrl-1` to `ctrl-9` a project,
`cmd-b` hides the sidebar and `cmd-shift-b` the panel. `cmd-=` and `cmd--` make everything larger or smaller, the text
of the terminals too. A question that would lose something asks first.

Three lists open over the window from any place in it, and Escape closes them. `cmd-shift-p` finds a command by its
name, runs it and shows its keys. `cmd-p` goes to a project, a session or an open terminal by its name, those that need
you first. `cmd-/` lists the shortcuts with the keys they have now. A command that does nothing where you are is in none
of them.

Without a vibestd the window says so and offers to start it. When the connection drops, what was read stays, and the
window catches up by itself.

## Sidebar

Every project once, merged across the machines it is on, with its status, and each machine that needs something: one
that needs a login offers the command. A project under the pointer shows a card with its machines, folders and agents,
and a button that opens its start page. After Control was held for two seconds the first nine projects show their
number. At the foot stands how much of its limits each harness on each machine has used.

The button beside the heading asks for a folder and makes it a project on this computer, which then opens. The menu of a
project starts a session in it, copies its path, opens it in the Finder, closes the tabs that can be closed, gives it a
colour, or archives it on every machine it is on. With live sessions it asks first, and archives them too after a yes.

`ctrl-tab` opens a card for each project, the ones opened last first. While Control is held another Tab goes on, and
Shift goes back; letting go opens the chosen project, and Escape stays. A short `ctrl-tab` goes to the project before
this one and shows no cards.

## Tabs and splits

The sessions a person started and the terminals of the open project, each in a tab; those that do not fit are counted
and in a list. A tab shows its agent's status, its name and the machine it is on, and says why it cannot be shown. It is
moved by a drag, renamed, put away and brought back. Closing a terminal asks first while a program runs in it. A session
is stopped from the menu of its tab, which names the agents that stop with it; the tab of one that ended stays until it
is closed.

The plus button beside the tabs offers a terminal and the harnesses, on each machine of the project, and opens what is
chosen in a new tab. `cmd-t` opens the start page instead: it takes a task and starts a session with the harness, on the
machine and in the project chosen there; a draft stays with its project, and a refusal says why. "Start an agent" on an
issue, a pull request or a branch opens it with the task written, and the tab takes that name; a session started from an
issue is linked to it.

`cmd-d` and `cmd-shift-d` split a tab with a new terminal, and an agent can stand there as well. The splits are resized,
swapped, zoomed and closed, by pointer or by key. The line over a pane names its program, folder, branch and status.

A helper, an agent that another agent started, has no tab of its own: a click on it in the panel opens a look at its
terminal over the page. From there it is stopped, or kept as a tab or beside the conversation, and later sent back.

## Panel

The open project's pages, each in a tab. The plus button opens one that is closed. A tab closes with its button, with
`cmd-w` while the keyboard is in the panel, or from its menu; a drag moves it. Each project keeps its own tabs. In full
screen the tabs stand over the whole page, with one that leads back to the conversation.

Overview says who waits for you, what is ready, and what is changed on the branch. Agents lists the helpers under the
open conversation, those that wait for you first, then the pinned ones. Issues shows the board or the list, finds an
issue by its words, makes a new one from a title, and changes its status and title; the chips on a card lead to its
sessions, files, pull requests and links. Notes shows the project's `notes.md`.

## Files, Library and Changes

Files shows the folder of the open conversation or terminal, on its machine, with git's marks. A click shows a file and
a second one keeps it in a tab: code with colours, numbers and find, Markdown as a document or as its source, and
pictures. It follows the disk, finds a file by its name, and opens it in its own program or in the Finder. A drag puts a
file into a terminal or the Finder. Library shows the files that agents and people keep in the project's folder of
vibest, the newest five on top.

Changes shows what is staged, unstaged and committed on a branch or in a worktree, and follows the terminal that has the
keyboard. A change shows its lines with colours, hidden ones open with a click, and a file can be marked as seen. What
is staged is committed with a message. Comments on lines go in one message to the agent whose changes are open. When git
refuses something, the page says what git said.

## Pull requests

The project's pull requests on GitHub in groups, with their checks and review, read with the person's own `gh`; without
it, or without a sign-in, the page says what to run. One opens in a tab of its own with its description, changes,
commits, checks and reviews.

## Attention and Automation

Attention lists every open item of every project, with the session that asks and its form; an answer sent there resolves
the item. An item of a disconnected machine stays, and takes no answer. Automation lists every automation with its next
run, and one can be paused, resumed or run at once.

When a session you started finishes or needs you while you look at something else, a message says so, with a sound, and
a click goes there. A helper's news goes to the agent that started it.

## Settings

Look: light, dark or as the system is, themes, fonts, sizes and spacing. Keyboard: which Option key is Alt, and the keys
of every command. Alerts: whether the messages sound, and with what. Machines: add one by its address, a host of the ssh
settings or an invite code, remove it, log in, and update vibest there or herdr-core here.

These settings are the client's own: files in `desktop` of the vibest home, which a person can edit. A change in an
editor shows at once, and a file with a mistake is named and left as it is.
