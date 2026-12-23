# The desktop client

What the native macOS client (`apps/vibest-desktop`) does, by part of the window. Each part says what a person can do
there and when it counts as working. It follows the layout of herdr-app without reading or writing herdr-app's own
document. The live terminal itself is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app).

## Window

One window: the sidebar, the open project's workspace and its panel, with room between them that a drag moves. The
sidebar and the panel hide, and the panel can fill the window. In a narrow window first the sidebar gives way, then the
workspace and the panel, and every button stays inside; the widths you chose come back with the room. What you select
stays on screen while lists are read again. Without a vibestd the window says so and offers to start it.

Keys work wherever the keyboard is, also in a terminal: `cmd-1` to `cmd-9` choose a tab, `ctrl-1` to `ctrl-9` a
project, `cmd-b` hides the sidebar and `cmd-shift-b` the panel. A question that would lose something asks first.

## Terminals

## Sidebar

Every project once, merged across the machines it is on, with its status, and each machine that needs something. A
machine that needs a login offers the command. A project under the pointer shows a card with its machines, folders and
agents, and a button that opens its start page. After Control was held for two seconds the first nine projects show the
number that opens them with Control.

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
over the whole page, with one that leads back to the conversation.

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
an answer sent there resolves the item. "Open session" shows the session, or the project's start page when no session
asks. An item of a disconnected machine stays, and takes no answer.

Automation lists every automation: the active ones first, then the paused and the finished ones. Beside the list, the
chosen one says when it runs, what it does and how its last run went. It can be paused, resumed and run at once there,
and it leads to the session that created it. What vibest refuses shows as a message in the corner of the window.

## Settings
