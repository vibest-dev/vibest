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
`cmd-shift-[` the next and the previous one, `ctrl-1` to `ctrl-9` a project, `cmd-b` hides the sidebar and
`cmd-shift-b` the panel. The menu bar has the same commands with their keys. A question that would lose something asks
first.

The plus button opens a terminal or an agent in the project, on this computer or on another of its machines; the letter
and the numbers in the menu do the same. `cmd-t` opens the start page: a task, which agent gets it and on which machine.
Its tab gives way to the session once that runs, and a start that fails says why and keeps the task. Each project keeps
what was typed and not sent. A project without a tab opens on its start page. An agent that cannot start says why, and
offers the command that helps when this computer can run it.

Left and right go along a row of tabs that has the keyboard, and enter opens one. A tab closes with its button or
`cmd-w`; that of a running session stays. `f2` names a terminal. A right-click on a tab copies the session's id or
stops it, and names a terminal or closes the tabs beside it. Stopping a session stops the agents it started too: then it
asks first and names them.

Closing the window hides the app and what runs in it goes on; `cmd-q` quits. The next start shows the same page, tabs,
panel, widths and window place, from `desktop/state.json` in the vibest home.

## Terminals

A project's sessions and terminals share one row of tabs. A session's tab shows the terminal it runs in. A terminal
without a session is a shell that herdr-core runs in the project's folder, on this computer or on the project's other
machine. Its tab has the title its program gives it, else its number, until a person names it.

Such a terminal belongs to the project, not to the window: it runs on when the app quits, and its tab is there again at
the next start. `exit` closes the tab. Closing the tab ends the terminal, after a question that names what still runs in
it. The next terminal then has the keyboard. A session that starts in a terminal takes over its tab.

A relative path in a terminal opens from the folder the terminal is in at that moment. Without a herdr-core, or with one
that is too old, the pane says so and gives the command that helps, with a button that copies it; the app runs no
installer itself.

## Sidebar

Every project once, merged across the machines it is on, with its open sessions, and each machine with its status. A
machine that needs a login offers the command.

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

Attention lists every open item of every project, with the issue, the session that asks, its last message and its form;
an answer sent there resolves the item. "Open session" shows the session, or the project's start page when no session
asks. An item of a disconnected machine stays, and takes no answer.

Automation lists every automation: the active ones first, then the paused and the finished ones. Beside the list, the
chosen one says when it runs, what it does and how its last run went. It can be paused, resumed and run at once there,
and it leads to the session that created it. What vibest refuses shows as a message in the corner of the window.

## Settings

A page each for the look, the keyboard, the alerts and the machines. A change shows at once and is there after a restart. The files are
in `desktop` in the vibest home, and hold only what differs from the usual:

- `settings.json`: colour mode, themes, single colours, zoom, fonts, the terminal, project marks and sounds.
- `keys.json`: the command of a key, such as `"cmd-j": "sidebar.toggle"`; `"terminal"` gives a key back to the program
  in the terminal.
- `themes/<name>.json`: colours laid over the light or the dark theme, by the names the vibest layout's themes use.

A file that cannot be read stays as it is, and the window says what is wrong with it. `cmd-+`, `cmd--` and `cmd-0` zoom
everything. On the Keyboard page a command takes the keys that are pressed next, and asks first when another command has
them.

## Alerts

When an agent needs you or has finished, a sound plays and a message in the corner names it; a click opens its session.
There is no message about the session you are looking at, and none about an agent that another agent started.

## Machines

The Machines page of the settings lists every environment of vibestd with its state and, when it is not connected, the
reason. There you connect a machine, remove it, and choose its icon. A machine is added over SSH or with an invite code
from it. When it has no vibest or an older one, or needs a login, the page gives the command to run; the client starts no
upgrade by itself.
