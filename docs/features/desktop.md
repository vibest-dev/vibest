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
`cmd-shift-[` the next and the previous one, `ctrl-1` to `ctrl-9` a project, `cmd-]` and `cmd-[` the next and the
previous agent of all projects, the pinned ones first, `cmd-b` hides the sidebar and `cmd-shift-b` the panel. The menu bar has the same commands with their keys. The project or the tab you choose has the
keyboard: its terminal, or the task of its start page. A question that would lose something asks first.

The plus button opens a terminal or an agent in the project, on this computer or on another of its machines; the letter
and the numbers in the menu do the same. `cmd-t` opens the start page: a task, which agent gets it and on which machine.
The panel shows the project as it is on that machine. The page's tab gives way to the session once that runs, and a
start that fails says why and keeps the task. Each project keeps what was typed and not sent. A project without a tab
opens on its start page. An agent that cannot start says why, and offers the command that helps when this computer can
run it.

Left and right go along a row of tabs that has the keyboard, and enter opens one. A tab closes with its button or
`cmd-w`; that of a running session stays. A session that ended keeps its tab or its pane, with the last it showed, until
you close it. A tab shows a picture of each program in it, the one with the keyboard in front, a dot when one of them
works or needs you, and marks for one that is pinned and one whose pane fills it. `f2` or a double-click names a tab,
and an empty name gives it its own back. A drag moves a tab, as Move tab left and right do, and the row keeps that
order. Where tabs do not fit, a number at that end counts them and lists them.

A right-click on a tab names it, splits it, copies the session's id or stops it, pins what runs there, or closes the
tabs beside it. "Put away" takes a tab out of the row while everything in it runs on. The button after the plus lists
the tabs put away and brings one back; one comes back by itself when what runs in it needs you or is through with its
work. Stopping a session stops the agents it started too: then it asks first and names them.

A session can be looked at without leaving the page: its terminal stands over the window and takes the keyboard. Buttons
there open it as a tab, keep it beside or below the pane that has the keyboard, pin it and stop it; another or `cmd-w`
closes the look. A right-click on an agent's card offers the same. The bar over the terminal of a helper, there and in
its tab, has the name of the agent that started it; a click leads back to that one.

Closing the window hides the app and what runs in it goes on; `cmd-q` quits. The panel reads files and git only while
the window can be seen. The next start shows the same page, tabs, panel, widths and window place, from
`desktop/state.json` in the vibest home.

## Terminals

A project's sessions and terminals share one row of tabs. A session's tab shows the terminal it runs in. A terminal
without a session is a shell that herdr-core runs in the project's folder, on this computer or on the project's other
machine. It starts in the folder of the pane that had the keyboard when that is on the same machine. Its tab has the
title its program gives it, else its number, until a person names it.

Such a terminal belongs to the project, not to the window: it runs on when the app quits, and its tab is there again at
the next start. `exit` closes the tab. Closing the tab ends the terminal, after a question that names what still runs in
it. The next terminal then has the keyboard. A session that starts in a terminal takes over its tab.

A tab can hold more than one terminal, a session's too. `cmd-d` and `cmd-shift-d` open a shell beside or below the pane
with the keyboard, on its machine and in its folder. The split buttons of a pane, the menu of a tab and "Split right
with…" open an agent there too, on any machine of the project; an agent starts in the project's folder.

Each pane of a split tab has a line at its top: its program, its name, its folder and branch, and its status. The
buttons on it split the pane, let it fill the tab and close it. A double-click names the pane, and a right-click has the
rest, such as the way back for a helper under the session that started it. A drag on the line moves the pane: near a
side of another pane it goes there, in the middle the two change places. The gap between two panes is dragged to give
them other sizes, and `pane.resize` does it from the keyboard. The Look settings can make the panes without the keyboard
paler. A pane goes when its terminal ends, and the tab goes on with the ones that are left. The arrangement and the
names are there again at the next start.

The open conversation, which the panel is about, is that of the pane with the keyboard. A shell counts to the session
beside it. A session or a terminal that is opened by its name, from a card or a link gets the keyboard in its pane, and
another pane that fills the tab gives way; a tab that is chosen goes on with the pane that had the keyboard last.

A right click in a terminal opens its menu, also when the program takes the mouse. "Send right-clicks to app" gives them to
the program; it stays with the terminal, and with Shift the menu still opens. Copying by key ends the selection.
Scrolling, selecting from the cursor and pressing another key are commands without usual keys: `keys.json` gives them some.
What is typed and what a program writes do not wait while the window draws.

A relative path in a terminal opens from the folder the terminal is in at that moment. The address of another session's
terminal, such as `t7`, opens a look into that session when it is clicked with Command. Without a herdr-core, or with
one that is too old, the pane says so and gives the command that helps, with a button that copies it; the app runs no
installer itself.

## Sidebar

Every project once, merged across the machines it is on, with its status, and each machine that needs something. A
button beside a machine that needs a login or an upgrade runs the command for it in a terminal. A project under the
pointer shows a card with its machines, folders and agents, and a button that opens its start page. After Control was
held for two seconds the first nine projects show the number that opens them with Control.

A project on another machine that has the name of one elsewhere keeps its name and shows its machine after it, here and
in every other list. Two of one name on one machine show the owners of their repositories, or the end of their folders.

The button beside the heading asks for a folder and makes it a project on this computer, which then opens. The right
mouse button on a project starts a session in it, copies its path, opens it in the Finder, closes the tabs that can be
closed, or archives it on every machine it is on. With live sessions it asks first, and archives them too after a yes.

`ctrl-tab` opens a card for each project, the ones opened last first, with who needs you, who works, the newest session
and its last message. While Control is held another Tab goes on, and Shift goes back; letting go opens the chosen
project, and Escape stays. A short `ctrl-tab` goes to the project before this one and shows no cards.

Three lists open over the window from any place in it, and Escape closes them. `cmd-shift-p` finds a command by its
name and runs it, and shows its keys. `cmd-p` goes to a project, a session or an open terminal by its name; the name of
its project finds a session too. `cmd-/` lists the shortcuts with the keys they have now. A command that does nothing
where you are is in none of them.

## Panel

The open project's pages, each in a tab. The plus button opens one that is closed. A tab closes with its button, with
`cmd-w` while the keyboard is in the panel, or from its menu, which also closes the others; a drag moves it. Left and
right choose a tab from the keyboard, and enter shows it. Each project keeps its own tabs. In full screen the tabs stand
over the whole page, with one that leads back to the conversation. The panes slide open and shut, and the mark of the open
tab slides along its row. An agent, an issue, a request or a project that comes or goes opens or closes in its place, and
"Working" has a mark that moves. Dialogs fade in, a message about something that did not work shakes, and the tick of
something done or copied pops in. With "Reduce motion" on in System Settings nothing moves.

Overview says where the open conversation works, or a terminal without one: its machine, folder and branch, how far the
branch is from its upstream and from the main branch, and what is changed, read again every ten seconds while the page is
shown. A click on what is changed leads to the changes of that folder. Its cards open the sessions that wait for you.
Notes shows the project's `notes.md`, read again each time the page is shown, or that there is none.

Agents shows the agents under the open conversation, each under the one that started it: the pinned ones first, then the
newest. The chevron on a card folds those under it away; the card then says how many they are, and how many of them need
you. A fold stays as you left it, after a restart too, and the settings say how the others start. A card opens its
session, over the page, and an issue on it shows that issue in Issues.

Issues shows the project's issues by status, on a board or in a list; a click on a heading folds it. The search marks its
matches and counts them, and enter and shift-enter walk them; the filter keeps some statuses. Each project has a search
and a filter of its own, here and in the list of pull requests. An issue opens the artifact, pull request, session or
link it leads to. Its icon sets the status, and Rename in its menu changes the title.

## Files, Library and Changes

Files shows the folder the open conversation works in, or the one a terminal without a session is in, on its own machine:
a tree with git's marks, where ignored tooling is dim, that follows the disk. A click previews a file, a second one keeps
its tab. Code opens in a read-only editor, Markdown as a document or as its source, images as a picture, and a file that
is gone or has no text says so. A search finds a file by its name; up and down choose among what it found, and enter
opens it. Each part of the path lists its folder. Without an open file the page lists what is changed. The menus of a
file copy its path, open it in its own program, show it in Finder and lead to the changes of the folder.

Code and diffs have the font and the size of the terminal, and code folds. Of a long text the first 400,000 characters
show. A click with `cmd` on a path in a terminal opens the file here with its lines marked: `src/a.rs:12`,
`src/a.rs:5-12`, `src/a.rs#L5-L12`, also in a terminal on another machine. A folder and a file without text open in their
own program. A file or folder dragged from a list into a terminal types its path there; for a terminal on another machine
the file is copied first.

Changes shows what differs in the worktree of the open conversation, or on a branch or another worktree picked there: the
staged files, the unstaged ones, and those of the commits since main, each with its state and lines, in groups that fold.
A click on a file shows its diff, and a click on the open file closes it. The page follows edits, staging and commits
within seconds while it is on screen, less often where git is slow, and says so when nothing is changed or git cannot be
read. For a terminal without a session it shows the repository the terminal is in, also one the project does not have, and
nothing where there is none. When git stops answering, the files of the last time stay under a line that says why.

Up and down go through the groups and files of Changes, through the pull requests, and through the lists that open from
a button there or from the path of a file. Enter does what a click does.

A message at the bottom and Commit make a commit: of the staged files, or of every change when nothing is staged. Enter
does the same, shift-enter begins a new line. When git or a hook refuses, the page says why and keeps the message, and
nothing stays staged that was not before.

The plus beside a line of the diff writes a comment on that line, or on all lines that are marked by a drag over their
numbers. It stands below its lines and moves with them; when the lines change it says so, and keeps the old ones. The bar
at the bottom counts the comments on the shown branch, over all its files, and unfolds them as a list: a click there
leads to the lines, and each comment can be edited or removed. Send gives them in one message to the agent of the open
conversation, or to another one of the project; the message names the file, the lines as they are when it goes, and
their text. Agents of one name show their machine, when they were last active, and which one is open. What was sent goes
out again only after it was edited. When a chosen agent is gone, Send waits for another choice. A file marked as seen
has a tick in its group until it changes. All of this, also a comment that is still being written, belongs to the
branch, wherever it is checked out, and is there again at the next start.

Library shows what a person reads in the project's vibest folder: the five newest files as small pages, and all of them
as a list with folders that open, sorted by name, size or date. A click opens the file in Files.

A click on an image opens it over the window. It zooms to ten times its size with the buttons, a pinch, a double-click
or the wheel with `cmd`, and moves by dragging. Close and Escape put it away.

## Pull requests

The pull requests of the project's repositories on GitHub, read with `gh` on the project's machine: open, draft, merged
and closed, in groups that fold. A row says what blocks it, how far its checks and its review are, which agent works on
its branch, its lines and its age. A search finds words or a number, and filters keep a status, a blocker or an agent.
One opens on a page with its description, changes, commits, checks and reviews, which left and right go through, its link
to copy and its page on GitHub. The page asks again every minute while it is on screen, or at once with Refresh, and says
what to do when `gh` is missing or not signed in, or when no repository of the project has a GitHub remote.

## Attention and Automation

Attention lists every open item of every project, with the issue, the session that asks, its last message and its form;
an answer sent there resolves the item. "Open session" shows the session. An item of a disconnected machine stays, and
takes no answer.

Automation lists every automation: the active ones first, then the paused and the finished ones. Beside the list, the
chosen one says when it runs, what it does and how its last run went. It can be paused, resumed and run at once there,
and it leads to the session that created it. What vibest refuses shows as a message in the corner of the window.

## Settings

A page each for the look, the keyboard, the alerts and the machines. A change shows at once and is there after a
restart. The files are in `desktop` in the vibest home, are read again when you change them, and hold only what differs
from the usual:

- `settings.json`: colour mode, themes, single colours, zoom, fonts, the terminal, project marks and sounds.
- `keys.json`: the command of a key, such as `"cmd-j": "sidebar.toggle"`; `"terminal"` gives a key back to the program
  in the terminal, also one of the terminal's own. `"send:make\r"` types a text. A command that takes a value has it
  after a colon, `"tab.select:3"`, or as `{ "command": "pane.resize", "args": { "direction": "left", "px": 80 } }`:
  `tab.select`, `project.select` and `agent.select` take `index`; `tab.move` takes `by`; `pane.resize` takes
  `direction` and `px`; `terminal.scroll` takes one of `to`, `lines` and `pages`; `terminal.select` takes `mode`
  (`cell`, `word` or `line`); `terminal.adjust-selection` takes `direction`; `terminal.send-key` takes `keys`.
- `themes/<name>.json`: colours laid over the light or the dark theme, by the names the vibest layout's themes use.

A file with a mistake stays as it is, the window says what is wrong with it, and what could be read last stays in use.
`cmd-+`, `cmd--` and `cmd-0` zoom everything. On the Keyboard page a command takes the keys that are pressed next, and
asks first when another command has them.

## Alerts

When an agent needs you or has finished, a sound plays and a message in the corner names it; a click opens its session.
There is no message about a session you are looking at, and none about an agent that another agent started. A session
behind a page over the whole window counts as one you do not see.

## Machines

The Machines page of the settings lists every environment of vibestd with its state and, when it is not connected, what
helps. What ssh or the network said stands in the log of vibestd. There you connect a machine, remove it, and choose its
icon. A machine is added over SSH or with an invite code from it. When it has no vibest or an older one, or needs a
login, a button runs the command for that in a terminal and another copies it. When this computer has the older vibest,
the button says that it upgrades this computer. The client starts no upgrade by itself.
