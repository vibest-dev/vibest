# The desktop client

What the native macOS client (`apps/vibest-desktop`) does, by part of the window. Each part says what a person can do
there and when it counts as working. It follows the layout of herdr-app without reading or writing herdr-app's own
document. The live terminal itself is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app).

## Window

One window: the sidebar, the open project's workspace and its panel, with room between them that a drag moves. The
sidebar and the panel hide, and the panel can fill the window. In a narrow window first the sidebar gives way, then the
workspace and the panel, and every button stays inside; the widths you chose come back with the room. What you select
stays on screen while lists are read again. Without a vibestd the window says so and offers to start it.

Keys work wherever the keyboard is, also in a terminal: `cmd-1` to `cmd-9` choose a tab, `cmd-shift-]` and
`cmd-shift-[` the next and the previous one, `ctrl-1` to `ctrl-9` a project, `cmd-alt-]` and `cmd-alt-[` the
next and the previous one, `cmd-b` hides the sidebar and `cmd-shift-b` the panel. The menu bar has the same commands with their keys. The project or the tab you choose has the
keyboard: its terminal, or the task of its start page. A question that would lose something asks first.

The plus button opens a terminal or an agent in the project, on this computer or on another of its machines; the letter
and the numbers in the menu do the same. "New terminal" in the menu bar opens one where the open tab is. `cmd-t` opens the start page: a task, which agent gets it and on which machine.
The panel shows the project as it is on that machine. The page's tab gives way to the session once that runs, and a
start that fails says why and keeps the task. Each project keeps what was typed and not sent. A project without a tab
opens on its start page. An agent that cannot start says why, and offers the command that helps when this computer can
run it.

Left and right go along a row of tabs that has the keyboard, and enter opens one. A tab closes with its button or
`cmd-w`; that of a running session stays. A tab shows a picture of each program in it, the one with the keyboard in
front. `f2` names a terminal. A right-click on a tab copies the session's id or stops it, and names a terminal or
closes the tabs beside it. Stopping a session stops the agents it started too: then it asks first and names them.

A session can be looked at without leaving the page: its terminal stands over the window and takes the keyboard. One
button opens it as a tab, another or `cmd-w` closes it.

Closing the window hides the app and what runs in it goes on; `cmd-q` quits. The panel reads files and git only while
the window can be seen. The next start shows the same page, tabs, panel, widths and window place, from
`desktop/state.json` in the vibest home.

## Terminals

A project's sessions and terminals share one row of tabs. A session's tab shows the terminal it runs in. A terminal
without a session is a shell that herdr-core runs in the project's folder, on this computer or on the project's other
machine. Its tab has the title its program gives it, else its number, until a person names it.

Such a terminal belongs to the project, not to the window: it runs on when the app quits, and its tab is there again at
the next start. `exit` closes the tab. Closing the tab ends the terminal, after a question that names what still runs in
it. The next terminal then has the keyboard. A session that starts in a terminal takes over its tab.

A tab can hold more than one terminal, a session's too. A split opens a shell beside the pane with the keyboard, on its
machine and in its folder. The gap between two panes is dragged to give them other sizes, and the grip at the top of a
pane to move it: near a side of another pane it goes there, in the middle the two change places. A pane can fill its tab
for a while. A pane goes when its terminal ends, and the tab goes on with the ones that are left. The arrangement is there
again at the next start.

The open conversation, which the panel is about, is that of the pane with the keyboard. A shell counts to the session
beside it. A session or a terminal that is opened by its name, from a card or a link gets the keyboard in its pane, and
another pane that fills the tab gives way; a tab that is chosen goes on with the pane that had the keyboard last.

A relative path in a terminal opens from the folder the terminal is in at that moment. The address of another session's
terminal, such as `t7`, opens a look into that session when it is clicked with Command.

Without a herdr-core, or with one that is too old, the pane says so and gives the command that helps. One button runs it
and another copies it, and a terminal that could not be opened says the same in a message. The app installs, starts and
updates herdr-core only when you press that button; terminals keep running through an update. One that your shell finds
is only started, never installed again. "Update herdr-core" is also a command.

## Sidebar

Every project once, merged across the machines it is on, with its status, and each machine that needs something. A
button beside a machine that needs a login or an upgrade runs the command for it in a terminal, and another copies it. A
project under the pointer shows a card with its machines, folders and agents, and a button that opens its start page.
After Control was held for two seconds the first nine projects show the number that opens them with Control.

What a machine has shows as soon as it says it: its projects, sessions, harnesses, issues, open items and automations
each come by themselves. When it cannot say one of them, as an older vibest on another machine may not, the rest shows
no less; the page that needs it says what is missing, from which machine and why, and it is asked for again every few
seconds.

A project on another machine that has the name of one elsewhere keeps its name and shows its machine after it, here and
in every other list. Two of one name on one machine show the owners of their repositories, or the end of their folders.

The button beside the heading asks for a folder and makes it a project on this computer, which then opens; without a
project the page has the same button. The right mouse button on a project starts a session in it, copies its path, opens
it in the Finder, closes the tabs that can be closed, gives it one of six colours, which then marks it in place of its
favicon, or archives it on every machine it is on. With live sessions on any of them it asks first, before it archives
anything, and archives them too after a yes. On an empty place of the list the button's menu adds a project and opens
the shortcuts and the settings.

`ctrl-tab` opens a card for each project, the ones opened last first, with who needs you, who is done, who works, the
newest session and its last message. While Control is held another Tab goes on, and Shift goes back; letting go opens the
chosen project, and Escape stays. A short `ctrl-tab` goes to the project before this one and shows no cards.

At the foot stand the used limits of each harness on each machine, such as "5h 42%", and when a used-up one resets.
Where vibest has no numbers there is nothing, and a limit that has reset is not shown until there is a new number.

Three lists open over the window from any place in it. Escape, `cmd-w` and the key that opened a list close it, and
the key of another one opens that in its place. `cmd-w` also closes a form or a question, and leaves the settings.

`cmd-shift-p` finds a command and runs it, and shows its keys. The five that ran last come first, then all of them in
groups. A few letters in their order find one, and so do other words: "fullscreen" finds "Zoom pane". It also has the
themes that are light or dark as what you see. `cmd-p` goes to a project, a session or an open terminal by its name,
also one that shares a tab; the name of its project finds a session too. It opens on where you are, and the sessions
that need you come first, then those that work. There `ctrl-d` closes the tab of the chosen row, and the last rows open
a session, a terminal or another project. `cmd-/` lists the shortcuts with the keys they have now, also your own, and
finds one by its name or its key. A command that does nothing where you are is in none of them.

## Panel

The open project's pages, each in a tab. The plus button opens one that is closed. A tab closes with its button, with
`cmd-w` while the keyboard is in the panel, or from its menu, which also closes the others; a drag moves it. Left and
right choose a tab from the keyboard, and enter shows it. Each project keeps its own tabs. In full screen the tabs stand
over the whole page, with one that leads back to the conversation. The panes slide open and shut, and the mark of the open
tab slides along its row. An agent, an issue, a request or a project that comes or goes opens or closes in its place, and
"Working" has a mark that moves. Dialogs fade in, a message about something that did not work shakes, and the tick of
something done or copied pops in. With "Reduce motion" on in System Settings nothing moves.

Overview says where the open conversation works: its machine, folder and branch, how far the branch is from its
upstream and from the main branch, and what is changed, read again every ten seconds while the page is shown. Its cards
open the sessions that wait for you. Agents lists the agents under the open conversation, the newest first; a card opens
its session, over the page, and an issue on it leads to Issues. Notes shows the project's `notes.md`, read again each
time the page is shown, or that there is none.

Issues shows the project's issues by status, on a board or in a list; a click on a heading folds it. The search marks its
matches and counts them, and enter and shift-enter walk them; the filter keeps some statuses. An issue opens the
artifact, pull request, link or session it leads to. Its icon sets the status, and Rename in its menu changes the title.

## Files, Library and Changes

Files shows the folder the open conversation works in, on its own machine: a tree with git's marks, where ignored
tooling is dim, that follows the disk. A click previews a file, a second one keeps its tab. Code opens in a read-only
editor, Markdown as a document or as its source, images as a picture, and a file that is gone or has no text says so. A
search finds a file by its name, and each part of the path lists its folder. Without an open file the page lists what is
changed. The menus of a file copy its path, show it in Finder and lead to Changes.

Changes shows what differs in the worktree of the open conversation, or on a branch or another worktree picked there: the
staged files, the unstaged ones, and those of the commits since main, each with its state and lines, in groups that fold.
A file shows its diff. It follows edits, staging and commits within seconds while it is on screen, and says so when
nothing is changed or git cannot be read.

Library shows what a person reads in the project's vibest folder: the five newest files as small pages, and all of them
as a list with folders that open, sorted by name, size or date. A click opens the file in Files.

A click on an image opens it over the window. It zooms to ten times its size with the buttons, a pinch, a double-click
or the wheel with `cmd`, and moves by dragging. Close and Escape put it away.

## Pull requests

The pull requests of the project's repositories on GitHub, read with `gh` on the project's machine: open, draft, merged
and closed, in groups that fold. A row says what blocks it, which agent works on its branch, its lines and its age. A
search finds words or a number, and filters keep a status, a blocker or an agent. One opens on a page with its
description, changes, commits, checks and reviews, its link to copy and its page on GitHub. The page asks again every
minute while it is on screen, and says what to do when `gh` is missing or not signed in.

## Attention and Automation

Attention lists every open item of every project, with the issue, the session that asks, its last message and its form;
an answer sent there resolves the item. Tab goes from field to choice to button, and Space or Enter presses them. A form
that could not be read says why, with a button that reads it again. "Open session" shows the session. An item of a
disconnected machine stays, and takes no answer.

Automation lists every automation: the active ones first, then the paused and the finished ones. Beside the list, the
chosen one says when it runs, what it does and how its last run went. It can be paused, resumed and run at once there,
and it leads to the session that created it. What vibest refuses shows as a message in the corner of the window.

## Settings

A page each for the look, the keyboard, the alerts and the machines. A change shows at once and is there after a
restart. The files are in `desktop` in the vibest home, are read again when you change them, and hold only what differs
from the usual:

- `settings.json`: colour mode, themes, single colours, zoom, fonts, the terminal, project marks and sounds.
- `keys.json`: the command of a key, such as `"cmd-e": "sidebar.toggle"`; `"terminal"` gives a key back to the program
  in the terminal, also one of the terminal's own. `"send:make\r"` types a text. A command that takes a value has it
  after a colon, `"tab.select:3"`, or as `{ "command": "pane.resize", "args": { "direction": "left", "px": 80 } }`:
  `tab.select`, `project.select` and `agent.select` take `index`; `tab.move` takes `by`; `pane.resize` takes
  `direction` and `px`; `terminal.scroll` takes one of `to`, `lines` and `pages`; `terminal.select` takes `mode`
  (`cell`, `word` or `line`); `terminal.adjust-selection` takes `direction`; `terminal.send-key` takes `keys`;
  `settings.open` takes `page`, and `theme.use` the `name` of a theme.
- `themes/<name>.json`: colours laid over the light or the dark theme, by the names the vibest layout's themes use.
  The dark themes `ink`, `moss` and `atom-one-dark` come with the app.

A file with a mistake stays as it is, the window says what is wrong with it, and what could be read last stays in use.
`cmd-+`, `cmd--` and `cmd-0` zoom everything. On the Keyboard page a command takes the keys that are pressed next, and
asks first when another command has them. `ctrl-alt-shift-escape` always brings the usual keys back. What stood in
`keys.json` is then in `keys.old.json`, or in `keys.old-2.json` and so on, for no file is written over; a message gives
the name. When that file cannot be kept, the keys stay as they are and the message says why. The Alerts page plays each
sound. A sound file that is gone or cannot be played gives way to the usual sound.

## What needs you

Everywhere the client shows a session, you can tell three states apart: it needs an answer, it is done and nobody has
looked at it yet, or it is idle. A project shows the most urgent state of its sessions, and a tab with several terminals
that of the one that has the keyboard. A session that is done turns idle once you look at it, on your other devices too:
its terminal is on screen as it is now, in a window that has the focus. While you look into a session, only that one
counts, not the ones under it.

`cmd-j` goes to what needs you next, over all projects: first the questions, then what is done and not looked at, each
with the longest waiting first. A session waits since its oldest open question. Pressed again it goes on, so that a
question can wait. A question that no session asks opens in Attention. What is on a machine that is not connected is
left out, since it takes no answer. When nothing needs you a message says so.

When an agent needs you or has finished, a sound plays and a message at the bottom right names it; a click opens its
session, and closes a look into another one. There is neither for a session you are looking at, nor for an agent that
another agent started. A session behind a page over the whole window counts as one you do not see. A machine that begins
to need a login says so in a message with a button for it, which stays until the machine has one.

## Machines

The Machines page of the settings lists every environment of vibestd with its state and, when it is not connected, what
helps. What ssh or the network said stands in the log of vibestd. There you connect a machine, remove it, and choose its
icon. A machine is added over SSH or with an invite code from it; the form lists the hosts of your SSH config, and a
click takes one. When it has no vibest or an older one, or needs a login, a button runs the command for that in a
terminal and another copies it. When this computer has the older vibest, the button says that it upgrades this computer.
The client starts no upgrade by itself.

The page also says which herdr-core this computer and each machine have. A button updates the one of this computer, and
another gives a connected machine with an older one the version of this computer. A machine that ends the agents with
your last login says so, with the command that changes it.
