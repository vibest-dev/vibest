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

Notes shows the project's `notes.md`, read again each time the page is shown, or that there is none. Overview leads to
the project's agents and issues, Agents lists those under the open conversation, and Issues shows the board or the list,
and finds an issue by its words.

## Files, Library and Changes

## Pull requests

## Attention and Automation

Attention lists every open item of every project, with the session that asks and its form; an answer sent there resolves
the item. An item of a disconnected machine stays, and takes no answer. Automation lists every automation with its next
run.

## Settings
