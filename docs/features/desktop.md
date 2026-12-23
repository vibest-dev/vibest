# The desktop client

What the native macOS client (`apps/vibest-desktop`) does, by part of the window. Each part says what a person can do
there and when it counts as working. It follows the layout of herdr-app without reading or writing herdr-app's own
document. The live terminal itself is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app).

## Window

One window: the sidebar, the open project's workspace and its panel, with room between them that a drag moves. The
sidebar and the panel hide, and the panel can fill the window. What you select stays on screen while lists are read
again. Without a vibestd the window says so and offers to start it.

Keys work wherever the keyboard is, also in a terminal: `cmd-1` to `cmd-9` choose a tab, `cmd-shift-]` and
`cmd-shift-[` the next and the previous one, `ctrl-1` to `ctrl-9` a project, `cmd-b` hides the sidebar and
`cmd-shift-b` the panel. The menu bar has the same commands with their keys. A question that would lose something asks
first.

A tab closes with its button or `cmd-w`; that of a running session stays. `f2` names a terminal.

Closing the window hides the app and what runs in it goes on; `cmd-q` quits. The next start shows the same page, tabs,
panel, widths and window place, from `desktop/state.json` in the vibest home.

## Terminals

## Sidebar

Every project once, merged across the machines it is on, with its open sessions, and each machine with its status. A
machine that needs a login offers the command.

## Panel

The open project's pages. Overview leads to its agents and issues, Agents lists those under the open conversation, and
Issues shows the board or the list, and finds an issue by its words.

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
