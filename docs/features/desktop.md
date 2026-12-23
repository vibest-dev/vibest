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

A relative path in a terminal opens from the folder the terminal is in at that moment. Without a herdr-core, or with one
that is too old, the pane says so and gives the command that helps, with a button that copies it; the app runs no
installer itself.

## Sidebar

Every project once, merged across the machines it is on, with its open sessions, and each machine with its status. A
machine that needs a login offers the command.

## Panel

The open project's pages. Overview leads to its agents and issues, Agents lists those under the open conversation, and
Issues shows the board or the list, and finds an issue by its words.

## Files, Library and Changes

## Pull requests

## Attention and Automation

Attention lists every open item of every project, with the session that asks and its form; an answer sent there resolves
the item. An item of a disconnected machine stays, and takes no answer. Automation lists every automation with its next
run.

## Settings

A page each for the look, the keyboard and the alerts. A change shows at once and is there after a restart. The files are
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
