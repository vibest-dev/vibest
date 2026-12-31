# vibest-herdr-app-layout

Vibest's own interface for [herdr-app](https://herdr.dev) 0.1.21. Not published to npm: each vibest release carries it as
`vibest-herdr-app-layout-<version>.tar.gz`, built from the same commit as its vibestd (see Build, test, install).

## What it shows

- **The first start**: a popup asks for a folder and a coding agent, and Start opens the first conversation
  ([S99](../../docs/features/entry.md#s99-the-first-start-in-the-herdr-app)). While nothing is open, the middle says
  what to do next, or opens the project used last.
- **Projects** on the left: vibest projects from every connected machine. The same repository on several machines
  shows as one project. A project with two or more running conversations holds them as rows: its program, its name and
  its status. Click the project's name to fold or unfold it, and a row to open that conversation. A folded project keeps
  the row you are in, and its own status is the most urgent one of the rows it hides. A project with one conversation or
  none is a single line: click it to open it. A row speaks for the agents it started too. Right-click a row for the menu of its
  agent; the menu of a single line has both the agent's and the project's items. The agent of a machine that is away
  stays, dimmed, and says why it does not open. It shows no status, in the sidebar or on the Agents page: nobody knows
  what it does now. Hover a project for its **+**; a project without a conversation always shows it. Rest
  the pointer on a row for its whole name, its program and its machine, and on a folded project for the list of its
  conversations, where a click opens one.
  A project's plain terminals stand after its agents, those opened in the desktop client too. **Terminal** in the new
  session menu opens one in the project's folder; the row's menu pins, renames and closes it. A project with a terminal is
  always a group, so that the terminal has its row. While a terminal is shown, the right panel is that computer's
  checkout. Closing the last one leaves you in the project: at its conversation, or at its start page if it has none.
- **Pinned** above the projects, once something is pinned; it stays in place while the lists scroll. Pin and Unpin are in the row's menu, and the pin is herdr's own,
  so every herdr window shows it and it ends with the terminal. A pinned conversation leaves its project; a project whose
  only conversation is pinned moves there as a whole, and one whose conversations are all pinned stays as a plain line
  that opens the project. Pinned agents that another agent started stay in the Agents panel only.
- **Spaces** under them: plain herdr spaces for quick terminals.
- **The name** at the top: the program and the name of the conversation in the middle. A window Herdr opens over it to peek at another agent leaves the name as it is. After the name stands the computer it runs on, when it is not this one; the start page shows it beside the folder. The start page says "New session" there,
  with a × that closes it. When an agent stops, its row leaves the sidebar. Stopping the open project's last conversation
  shows its start page. A conversation handed to another program stays selected, and the middle says "Starting…" until
  that program's terminal opens. An agent started from another computer counts under its starter.
- **The middle**: the conversation's terminal, or the project start page where you pick a harness and a
  role. The role button shows the default role, which a plugin can still change, or the one you picked, and lists every
  role with its description; a pick holds for that session only. "Start with a task…"
  in the new session menu opens that page.
- **The right panel**: Overview, Agents and Issues. Overview carries the number of what waits in this project and shows finished work under Ready to review plus its Attention items below the project's facts. Use **+** to open Notes, Library, Files, Changes (projects with a repository only) or a closed tab. A project with a repository has PRs from the start.
  A tab is as wide as its name, up to a limit where the name is cut. Hover to close a tab or see its full name or file path.
  The strip scrolls to keep the selected tab in view. Opening an issue, pull request or Library document keeps its list beside it when wide (or shows a back button when narrow); double-click keeps it in a tab of its own. Clicking a repository file opens a preview tab, named in italics; double-click keeps it. Each project
  remembers its tabs, selection, issue view and folds. In full screen, the first tab returns to the project chat.
  Click an image to open it large (`vibest-image`): pinch, `cmd`-scroll, double-click or the buttons zoom, and scrolling
  or dragging moves it.

The number beside Attention is its open items plus the agents that wait for you; the Dock icon shows it too.

**Changes** has the files beside the diff: drag the edge to make their list wider, or hide it with the button in the
header. A click on a group's heading folds it. Long lines wrap. Below them, a message commits what is staged, or
every change when nothing is. When git refuses, the panel shows what git said.
The button under it is the next step, up to the pull request: "Commit, push and open a pull request", "Push", or the
pull request that has it all. It asks the agent that works in that folder, or opens the start page of a new one with
the task. A repository without a remote has no such button.
Click a line of the diff to write a comment on it: the box is below the diff, and the comment then stands under its
line, where a click opens it again. An empty comment goes away. **Copy** in the box puts the code of the line on the
clipboard, without its + or - and its number. "3 comments" lists them all, also those on other files,
and Send puts them into one message to the agent that works in that folder. While none does, Send is off and the bar
says so. Until they are sent they stay with their branch while the app runs, wherever it is checked out; those on a
worktree without a branch stay with its folder. A comment follows its line when the file changes.

What there is to say about connections is one line beside the Settings button, never a row among the projects: the
layout's own state, else an environment that needs a login or runs another vibest version, else one that is
connecting. A press offers the login command and the upgrade, or opens Settings. An offline environment is left out,
and so is an offline machine under Spaces.

**PRs** lists the project's GitHub pull requests in Open, Draft, Merged and Closed groups, read with the project
machine's GitHub CLI (`gh`) while the tab is visible. Open starts expanded. A row says how far the checks and the review
are, what blocks the merge and which agent works on the branch. Click a row to open the pull request beside its list (or full width with a back arrow when narrow), and double-click to keep it in a tab of its own;
Changes shows its diff. Under its branches stands the one next step: "Ready for review", "Fix the failing
checks", "Resolve the conflicts", "Address the review" or "Merge", or what it waits for. Merge asks once. "Follow until
merged" has an agent watch it, and "Start an agent" opens the start page with the pull request as its task. The layout
changes a pull request only on such a click and never asks for a token. The interface never shows
vibest's raw error text.

## Keyboard shortcuts (macOS)

- `cmd-t` or `cmd-n` opens the new session menu in a project. Choose a harness to start a session. On Attention and
  Automation it opens the menu of the project or space you came from.
- `cmd-1` through `cmd-9` open a conversation of the project by its position, folded or not, or a tab of a plain space. `ctrl-1` through `ctrl-9` open a project by its position.
  Both keep the project's own order, also when something is pinned.
- `cmd-w` closes New session, a closable panel tab, a tab in a plain space or a project's terminal. It closes the panel tab when your last
  click was in the right panel. Closing New session returns to the project's previous conversation or, if none is
  running, its Overview. It does not close a running top-level session, nor anything
  behind an agent opened from Agents or behind a panel that fills the window.
- `cmd-shift-w` closes a pane in a plain space or a non-session pane.
- `cmd-shift-b` shows or hides the right panel of a project. In full screen it leaves full screen. It does nothing on
  Attention, Automation and a plain space, which do not show that panel.
- `cmd-d` and `cmd-shift-d` go to the program in the terminal. They do not split the pane.

Herdr-app 0.1.21's command palette shows global shortcuts even when this layout overrides them. The Keybinds
dialog lists both bindings. The layout binding wins over the global one.

Herdr sends a mod's command only to a copy that is shown. The visible sidebar and top bar can be hidden, so
`sidebar-keys` and `topbar-keys` (`"props": { "keys": true }`) stay shown and are the only copies that listen.
`sidebar-keys` also carries out menu choices and opens a session once it has started. `topbar-keys` also holds the
connection to vibestd (see vibest data).

## Files

Source lives in `src/`, laid out like the herdr-app home it installs into (`~/.config/herdr-app`, or
`$HERDR_APP_HOME`). `pnpm build` writes that home, ready to copy, into `dist/`, which is gitignored and never committed.

| Path                                                          | What it is                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| `src/layouts/vibest.json`, `src/layouts/vibest.svg`           | the layout and its preview                                   |
| `src/themes/vibest-light.json`, `src/themes/vibest-dark.json` | optional light and dark themes (see Look)                    |
| `src/keys.json`                                               | key bindings merged into the home's `keys.json` on install   |
| `src/mods/<name>/`                                            | one mod: `mod.json`, `index.ts`, its other sources and tests |
| `src/shared/`                                                 | code two or more mods use, with its tests                    |
| `types/herdr-app-0.1.21/`                                     | herdr-app's own `herdr.d.ts` and `gpui-kit.d.ts`, unchanged  |
| `build.ts`, `pack.ts`                                         | the build (`src/` to `dist/`) and the release asset          |

## Look

Like the shipped `main` layout, `vibest` has no look of its own: the person's `settings.json` (and Settings) decides
fonts, sizes, theme, colors and appearance. The vibest themes are optional; pick them in Settings, or set them in
`settings.json`:

```json
"theme": {"light": "vibest-light", "dark": "vibest-dark"}
```

Projects and spaces are marked with a colored square with letters, as in the desktop client; a project with a favicon
shows that instead.
The layout is titled Vibest in herdr-app's layout list.

## Layout

See the [layout tree](src/layouts/vibest.json). Zero-height copies of the sidebar and top bar (`sidebar-keys` and
`topbar-keys`) keep their commands available even when the corresponding view is hidden.

Projects and spaces are two views of the workspace, never mixed (the sidebar's Attention and Automation rows open a
third, `hub-view`, over either; `first-view` takes their place while nothing is open or vibest cannot be reached, but
never that of an open terminal): `project-view` has the name of the
conversation or of the project's terminal, the start page and the right panel;
`space-view` has the space's own tabs and its terminals, and nothing of a project. They have the
same cards, and share no top bar code. Which one shows follows
the space herdr is in (`viewMode` in `src/shared/session-ui.ts`): the space that holds project conversations, or the
start page, shows `project-view`; any other space shows `space-view`, whatever runs in its terminals. A view that does
not show does not render, so `sidebar-keys` alone decides where the window goes (`followNavigation`); the views only
read.

Stopping an agent does not delete its session. To reopen a stopped local root conversation, run
`vibest ls --stopped` in an hc terminal in the project directory, then `vibest --resume <id>`. With
`--harness <harness>` another harness goes on with its task, messages and replies so far. To read its latest
reply without restarting it, use `vibest result <id>`. Opening a project with no running conversations shows its
start page, which also lists under "Earlier" the last five root conversations that have ended and are not archived; a
press reopens one.

The terminal area and right panel are separate rounded cards with a 4 px gap. The native layout follows
`PANE_CARD` and `PANE_SPLIT` in `src/shared/tokens.ts`. The panel tab bar has no line below it. The selected tab has
a filled background. The file toolbar and explorer use one theme-coloured hairline each. Only the two inner edges
are draggable: the sidebar's edge facing the workspace and the right panel's edge facing it. The window's own edges are
padding, not dividers. Dragging resizes within each node's `min` and `max`, and herdr-app remembers the width in
`layouts/.state/vibest.json`. No mod calls `layout.set`, which would clear that memory. `vibest-context-menu`,
`vibest-new-menu`, `vibest-panel-menu`, `vibest-new-issue` and `vibest-handoff` are overlays the other mods open.

`firstStart` in `src/shared/first-start.ts` decides from plain facts whether the popup comes and which page the middle
shows. `sidebar-keys` opens the popup, once per start of the app, and the last used project; `vibest-first-start` draws
both the popup and the page. It asks vibestd once whether there was ever a session. While vibest is not installed, it
looks for the program every 3 seconds. Herdr puts a window under a dialog, so the terminal of Update or Set up opens
as a second dialog above the popup.

## Mods

- `src/mods/<name>/index.ts` is the mod's entry and builds to `dist/mods/<name>/main.js`; nothing else is an entry.
- A mod imports only from its own folder and `src/shared/`; `src/shared/` imports nothing from `src/mods/`; there are
  no cycles. `mod-folders.test.ts` checks these rules, and that every mod folder has an `index.ts` and a `mod.json`.
- In a mod, `index.ts` reads herdr or vibest and keeps the view's state, the data modules turn what was read into
  plain values and import nothing from gpui (their tests sit beside them), and `view.ts` draws.
- herdr-app stops a render that takes too long and shows an error in place of the view. Read, sort and group when data
  arrives or a control changes, not in render, and draw a list without a bound with `RowList` (`src/shared/row-list.ts`).
  It draws the rows on screen and is one Tab stop: up and down move the selection, enter does what a click does. Give it
  the same array until the rows change. Library, Files and Changes use it.
- `src/mods/vibest-sidebar/spaces.js` is a plain JavaScript fork of herdr-app 0.1.17's shipped `spaces` mod and is not
  linted; porting it to TypeScript is open work. In that mod, projects live in `projects.ts` and `projects-view.ts`,
  spaces in `spaces.js`, and `sidebar.ts` composes the two into the one scrolling list.

Types come from herdr-app 0.1.21's own `herdr.d.ts` and `gpui-kit.d.ts`, vendored unchanged in
`types/herdr-app-0.1.21/`; `tsconfig.json` maps `herdr` to the first. The types of what vibestd sends and takes
(event stream items, issues, attention items, project info, harness choices, launch payloads) come from
`@vibest/protocol` and `@vibest/schema` as type-only imports in `src/shared/`; a mod takes them from there.

The mods run in herdr-app's gpui-kit JavaScript: no Node, Effect or `setTimeout`, and a mod cannot import files from
another mod's folder, so `build.ts` empties `dist/`, bundles each `src/mods/*/index.ts` it finds on its own into
`dist/mods/<name>/main.js`, inlining what it uses from `src/shared/`, with `gpui-kit`, `gpui-base` and `herdr` left
external, and copies `layouts/`, `themes/` and each `mod.json` beside them.

Herdr runtime limits to keep in mind when writing a mod:

- **Virtual list rows (`uniform_list` / `RowList`)**: elements are rebuilt inside the renderer callback during layout on
  every frame, and `on_click`, `on_mouse_down` and other element handlers throw there. Use `on_item_click` on the list,
  or a plain scrolling column (`overflow_y_scrollbar().track_scroll(handle)`) when rows hold interactive controls.
  `ScrollHandle.scroll_to_item(index)` targets direct children of the tracked container by zero-based index.
- **No state creation in `render()`**: `InputState.new`, `TextareaState.new`, `ScrollHandle.new` and `cx.focus_handle()`
  throw if called during `render()` (or inside a virtual-list renderer). Create persistent handles in `init()`, or
  create dynamic inputs from an async task (`Inputs` in `src/shared/inputs.ts`) and release them in `close()`.
- **Keyboard and pointer behavior**: `Tab` and `Shift-Tab` arrive as focus actions rather than `on_key_down` keys.
  Inside a clickable heading that holds a selectable `TextView`, Herdr 0.1.21 fires `on_click` before the element's
  `on_mouse_up`, reports `on_selection_change` only after painting, and counts keyboard activation as `click_count === 1`,
  while a pointer drag that ends inside bounds still fires `on_click` and bubbles `mouse_down` to the window drag
  region. Record the press origin in `on_mouse_down`, observe pointer motion and release passively with
  `on_window_mouse_move` and `on_window_mouse_up` on a plain flex wrapper (without relying on `pressed_button` or
  `on_mouse_move` propagation past `TextView`), consume the drag flag in `on_click`, and track focus on the card inside
  an outer `on_mouse_down("left", stop_propagation)`.
- **Tests**: Vitest has no runtime `herdr`, `gpui-kit` or `gpui-base` module, so keep tested logic free of runtime
  imports from those three and inject host callbacks at the mod boundary.

## vibest data

`topbar-keys` owns the single event stream on every page. Other mods read the shared values
`vibest.environment.state`, `vibest.environment.harnesses`, `vibest.environment.issues`, `vibest.environment.replies`,
`vibest.attention`, `vibest.hub` and `vibest.hub-counts`. Write only changed values after startup: herdr-app saves them all on every write.
Request IDs, commands, file contents and unsent answers stay in memory. The feed shares only the badge count, the session’s need for an answer and a revision number. Attention reads the requests again when the revision changes.

Which rows the sidebar has, what a folded project keeps and which status it shows is one pure function, `sidebarRows` in
`packages/state/src/sidebar-rows.ts`. It works from the project's stored tabs, brought up to date with the same function
as the top bar's (`liveProjectTabs`), writing them only when the person renames a session in the sidebar. The folded
projects are stored as a list of project keys in `vibest.folded-projects`; without it every project is open.

The sidebar follows the desktop client's measures, not the spacing of the other mods. They are in
[sidebar-row.ts](src/shared/sidebar-row.ts), for the Attention and Automation rows, the projects and the spaces alike.

Key sessions by `(environmentId, sessionId)`, never by display name. See [startFeed](src/shared/vibest-source.ts)
for per-environment reads and [ListOrder](../../packages/state/src/watch-state.ts) for buffering and replay.
The vibestd home is `home` in `vibest.json` in the herdr-app home, or `~/.vibest`.

On reload the app rebuilds its view from vibestd; it does not replay old launch requests. An empty daemon shows
no projects or tabs. Tab selections from before protocol 63 used machine names rather than environment IDs. The app
leaves those values untouched and starts new caches under `vibest.environment.*`.

Projects with an identity for every repository keep their marks and recent order. For a directory with no repository,
or with any repository missing an identity, the key changes from a machine name and directory to an environment ID
and directory. Old marks and recent entries for these projects stay stored but no longer match. Opening a directory
again records its new key in the recent list; it does not restore the old mark.

When the owner starts, it publishes the stored state with the note "Connecting…". It shows the sessions and clears the
note as soon as `project.list` and `session.list` have answered; `session.status`, which reads Git, and the other lists
come after and fill in the branch and "Needs you". What an event said meanwhile stands over an older answer. An agent
that has exited leaves the lists at once; one that waits or starts, also again after a message, stays. After a lost
connection it tries again at once, then every 3 seconds. Every request carries the protocol number
the mods were built with (`PROTOCOL` in `@vibest/schema/version`, a constant-only module), never the one in
`vibestd.json`. A stream that cannot be followed leaves one of three fixed notes (`vibest-model.ts`): vibestd is not
running or not reachable, it refused the mods' protocol, or it refused for another reason; what vibestd wrote in its
answer is never shown. A machine's harness changes come as `harness.updated`.

Every call to vibestd goes through `src/shared/vibest-api.ts`: it names each call by its operation id, and a route
table gives the method and path, which typecheck holds equal to that endpoint in `@vibest/protocol` (`DefinedEndpoint`).
A call's params, query, payload and answer take the endpoint's wire (encoded) types, and a call that leaves out the
params or payload its endpoint needs does not typecheck. Requests for a project or session, including
`session.launch`, carry the owner's UUID in `vibest-environment-id`. The mods cannot run the protocol's Effect
client, so the types are type-only and the request is a plain `fetch` (`vibest-source.ts`); the event stream builds
its path from the same table. The vibestd address and token come from `vibestd.json` in the vibestd
home.

The Changes picker reads Git's worktree list. For detached worktrees it also asks the selected environment for the
project's recorded owners (`worktree.list`), so stopped and archived sessions can still supply a title. An unowned
worktree shows its folder instead; picking a row still selects its exact checkout path. Local branches no worktree
has checked out follow the worktrees and show only their commits. The list groups a checkout's changes into Staged,
Unstaged (new files included) and the branch's commits ahead of its base: `origin`'s default branch, else
`origin/main`, else local `main`; without any of them the panel says the comparison is unavailable. In a narrow panel the file list gives way first, and folds away when the diff would be under 240; `Show files` opens it until the panel is wide again. While files change in a
checkout on this machine, the panel reads it again every 2 to 3 seconds.
One `grep -c` counts the lines of all new files. GNU grep prints 0 for a binary file where BSD grep leaves it out, so on
Linux a new binary file is not marked `binary`; nothing drawn depends on it.

A project without a repository (`hasRepositories` in `packages/state/src/project-groups.ts`) has no Changes tab, no branch
row in Overview, no "Show changes" in Files and no worktree actions in the new menu of a space in its folder. A project
that is not listed yet counts as one with a repository.

Overview, Files, Changes and PRs read git, folders and GitHub only while their tab is on screen and the window is visible
(`panelShows` in `panel-tabs.ts`); Spaces reads git and the machines only while the window is visible, and notes which
repositories on this machine changed meanwhile. When a tab or the window comes back, whatever is due or has changed is
read at once. Overview keeps the last branch and numbers of each folder and shows them until git has answered again.

Attention shares one view between the sidebar's Attention page (all projects, grouped by project, newest first within each project) and a project's Overview tab (one project, flat list, with **< Overview** back). From 860 points of its width a 300-point list stands beside the selected question; below that width the list sits behind **"N of M"** with previous and next buttons. The question shows its title with **Dismiss** at its end, the agent line (agent name, machine, optional issue button and age), and the text and form in one flow up to 648 points wide. An agent's A2UI form is drawn whole in its own order with nothing pinned; an item without a form shows its summary and an **Answer** field with **Open session** and **Send**.

Markdown links in the question open documents, pictures, pull requests and issues in place below the agent line, with the open item's icon, name and a close button at the right end of that line. Because Herdr's Markdown view cannot draw links as icon chips, links stay plain links; web addresses and HTML files open in the system browser. While something is open, the question sits at the foot as a one-line bar that unfolds upward to at most four fifths of the stage height, with a row of 56×40 thumbnails above it when two or more in-place links exist. Answer a question, choose a named plan decision or allow or refuse a tool here. **No** sends the words you entered instead. Without words Claude stops its turn, but a Claude subagent goes on. **Open session** (or the agent name in the agent line) takes you to the terminal, including for prompts only the terminal can answer. Failed agents stay with their starters.

In a project's Overview (`vibest-agents`), what waits for that project on all its machines stands below the project's
facts; pressing a row opens the project's Attention view in the same tab, and pressing **< Overview** or the Overview
tab returns to the landing page. Because Herdr gives each mod its own memory, unsent answers stay in memory in the
place where they were typed and are not exchanged between Overview and the sidebar's Attention page.

Attention explains a blocked answer and lets you retry a failed form load. An answer resumes a stopped session. If
someone else closes the item, your unsent draft stays until you see **Closed elsewhere** and leave or choose another
item.

The summary, body, captions, field labels and errors of an item can be selected and copied, and so can the title, facts and fields of an agent's question. Buttons, option labels, the issue line, the lines that say where an item comes from and short status lines cannot.
A press anywhere on the card gives it the keyboard, so a drag that begins beside the text can be copied too.
On the two pages the head and the space around the list move the window; the card does not.
Plain text goes through the Markdown view, the only one that can select, with its punctuation escaped. That view
keeps spaces and tabs within a line; those at the start or end of a line, which Markdown drops, are written as character
references. So a plain text with indented lines looks as it was written and is not drawn as a code block.
A body stays one view, so Select All takes all of it. Below it is one **Copy code** button for each top-level code
block; a block in a list or a quote has none. The blocks of the shown item are kept until its text changes.

Agents groups agents under their starters, with waiting branches first, then pinned agents. Fold a branch to see
how many agents are under it and how many need you. Failed agents show why they stopped. Right-click a row for its session menu.

The Agents panel reads the shown project's issues, project info (`issue.list`, `project.current`) and notes when the
shown project changes, one of the panel's own tabs is opened, the project itself changes, or the connection to vibestd
comes back. A session that starts, changes or ends reads nothing. `issue.updated` rows from the stream are applied to
the issues read, and Overview takes the open attention items from `vibest.attention`. Notes edited while the Notes tab is
open appear when the tab is opened again. The Issues tab lists only issues and its badge counts open issues. Use
**New issue** to create one from a title; right-click an issue to start an agent on it, or press an issue that has no agent yet, and the branch menu in Changes starts one on the shown branch. Issue links in Attention, Overview and Agents reveal the card, and a pull
request on an issue opens in the panel for a GitHub project or in the browser otherwise.

Library lists the project folder returned by `project.current` on its own machine: notes, preferences, artifacts and
memory. It shows the five most recently modified files above a tree sortable by name, size or modification time.
A folder is read when it is first opened, and the shell on that machine picks the five.
Markdown previews omit YAML front matter. Source shows the original text. Library excludes session storage and scratch files.
Files browses the workspace instead. The same viewer opens files from either source, with sibling menus in the
breadcrumb and a Preview/Source switch for Markdown. Its search has a choice, Names or Contents: Contents lists the
first 100 matching lines (`git grep`, or `grep` in a folder without Git; the words as typed, either case) and a press
opens the file at that line. In both, the field keeps the keyboard: Down and Up move the mark through the results, Enter
opens the marked one and Escape empties the field, which shows the tree again. The first time this layout loads, each project starts with the
default tabs: the former shared panel selection did not record which project owned its open files.

Notes asks `project.current` for the project folder and
reads `<folder>/notes.md` through herdr, locally or using the hc machine alias for the project's environment.
The local vibestd forwards requests for issues, attention and the project folder to the selected environment.
The panel reads a project only while the live stream lists it there and the project's machine has returned its lists
(`mayRead` in `packages/state/src/panel-data.ts`): not while the shared state has a note (connecting, disconnected or
refused). A machine that cannot be reached returns none, so the panel asks once and says that it could not load. vibestd
answers `ProjectNotFound` for a directory it has no project for and records nothing.

Projects merge across machines as a view only (`project-groups.ts`): the key is each repository's identity, so a fork
stays apart from its upstream; a project with several repositories uses all of them; one without a remote stays on its
own (`environment:environmentId:directory`). This computer comes first and is where a click on the project goes.

Other environments' projects arrive through the local vibestd (`vibest environment add`); vibestd connects and
reconnects them on its own. The Projects sidebar reads only `environment.list`: it shows each environment that is neither
connected nor offline with the state vibestd reports (`packages/state/src/machine-links.ts`). The projects list holds
no row for them; the sidebar footer says it beside Settings. It never reads herdr's machines or adds an environment
itself, and says nothing of environments unless the event stream is live.

## Build, test, install

```sh
pnpm --filter vibest-herdr-app-layout build   # src/ to dist/
pnpm --filter vibest-herdr-app-layout test    # the tests beside the code, and the mod folder rules
pnpm --filter vibest-herdr-app-layout check   # herdr-app check on every dist/mods/*/ folder
```

Each vibest release carries these mods as `vibest-herdr-app-layout-<version>.tar.gz`, built from the same commit as its
vibestd and listed in the release's `SHA256SUMS`. vibest's installers never touch the herdr-app home.

Updating: the sidebar footer shows an Update layout button next to Settings when the running vibestd is newer than the
installed layout or refuses its protocol. `pack.ts` puts the version in the archive's mods (`layout-version.ts`); a plain
`build` has none, so it shows the button only when it is refused. The button downloads the archive and `SHA256SUMS` of
the running vibestd's release, checks the checksum, replaces every `vibest-*` mod, `vibest.*` layout and `vibest-*` theme
in the herdr-app home whole, deletes the ones the archive no longer has and merges the archive's `keys.json` keeping
your bindings; herdr-app reloads the mods. It never touches `settings.json` or anything not named vibest. So copy a
vibest mod under a name that does not start with `vibest` before customising it.

First install: ask your coding agent in herdr-app to add `herdr.dev/layouts/vibest-dev/vibest-herdr-app-layout`. That
listing is the repository [vibest-dev/vibest-herdr-app-layout](https://github.com/vibest-dev/vibest-herdr-app-layout):
its `RECIPE.md` and `preview.png` are written there by hand, and each release's publish job replaces its `keys.json`,
`layouts/`, `mods/` and `themes/` with that release's archive, in a commit tagged `v<version>`. It may be older than your
vibest; then Update layout brings it to your version. Never add it again to update it. To install by
hand instead, unpack the release archive (or `bun pack.ts <version> <dir>`) into the herdr-app home
(`$HERDR_APP_HOME`, default `~/.config/herdr-app`) and merge its `keys.json` into the home's. Then:

```sh
herdr-app do layout.switch --name vibest
```

In the vibest layout, holding `ctrl` and pressing `tab` opens the project switcher (`vibest-switcher`): a row of cards,
one per project, most recently opened first, with the previous project picked. `tab` and `shift-tab` move the pick
while `ctrl` stays held; releasing `ctrl` (or `enter`, or a click) opens the picked project, and `escape` closes it
with no change. A card shows the project's name, how many sessions need you, work or wait, the newest session, and the
first lines of the newest reply. The switcher hands the pick to `vibest-sidebar` as its command
`switcher-closed:<project>` and reads `tab` presses that reached the main window from the shared value
`vibest.switcher-steps` (`switcher-signal.ts`).

To switch to the next layout on macOS, press `cmd-shift-l`. To remove the layout, delete the copied files.
