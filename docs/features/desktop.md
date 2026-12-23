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

Every project once, merged across the machines it is on, with its open sessions, and each machine with its status. A
machine that needs a login offers the command.

## Panel

The open project's pages, each in a tab. The plus button opens one that is closed. A tab closes with its button, with
`cmd-w` while the keyboard is in the panel, or from its menu, which also closes the others; a drag moves it. Left and
right choose a tab from the keyboard, and enter shows it. Each project keeps its own tabs. In full screen the tabs stand
over the whole page, with one that leads back to the conversation.

Overview says where the open conversation works: its machine, folder and branch, how far the branch is from its
upstream and from the main branch, and what is changed, read again every ten seconds while the page is shown. Its cards
open the sessions that wait for you. Agents lists the agents under the open conversation, the newest first; a card opens
its session, and an issue on it is shown in Issues. Notes shows the project's `notes.md`, read again each time the page
is shown, or that there is none.

Issues shows the project's issues by status, on a board or in a list; a click on a heading folds it. The search marks its
matches and counts them, and enter and shift-enter walk them; the filter keeps some statuses. An issue opens the
artifact, pull request, link or session it leads to. Its icon sets the status, and Rename in its menu changes the title.

## Files, Library and Changes

## Pull requests

## Attention and Automation

Attention lists every open item of every project, with the session that asks and its form; an answer sent there resolves
the item. An item of a disconnected machine stays, and takes no answer. Automation lists every automation with its next
run.

## Settings
