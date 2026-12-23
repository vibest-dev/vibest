# vibest-herdr-app-layout

Vibest's own interface for [herdr-app](https://herdr.dev) 0.1.21. Not published to npm: each vibest release carries it as
`vibest-herdr-app-layout-<version>.tar.gz`, built from the same commit as its vibestd (see Build, test, install).

## What it shows

- **Projects** on the left: vibest projects from every connected machine. The same repository on several machines
  shows as one project.
- **Spaces** under them: plain herdr spaces for quick terminals.
- **Tabs** at the top: the project's running conversations. When an agent stops, its tab closes. Stopping the open
  project's last conversation shows its start page.
- **The middle**: the conversation's terminal, or the project start page where you pick a harness.
- **The right panel**: Overview, Agents and Issues. Use **+** to open Notes, Library, Files, Changes, PRs (GitHub projects only) or a closed tab.
  Tabs have the same width. Hover to close a tab or see its full name or file path. The strip scrolls to keep the selected tab in view.
  Click a file to open an italic tab marked **Preview**. Double-click the tab to keep it when you preview another file. Each project
  remembers its tabs, selection, issue view and folds. In full screen, the first tab returns to the project chat.
  Click an image to open it large (`vibest-image`): pinch, `cmd`-scroll, double-click or the buttons zoom, and scrolling
  or dragging moves it.

An environment that is connecting, needs a login or runs another vibest version shows under the project list with
the state vibestd reports; an offline one is left out, and so is an offline machine under Spaces.

**PRs** lists the project's GitHub pull requests in Open, Draft, Merged and Closed groups, read with the project
machine's GitHub CLI (`gh`) while the tab is visible. Click a row to open the pull request in a panel tab. The layout
never asks for a token or changes a pull request. The interface never shows vibest's raw error text.

## Keyboard shortcuts (macOS)

- `cmd-t` or `cmd-n` opens the new session menu in a project. Choose a harness to start a session. On Attention and
  Automation it opens the menu of the project or space you came from.
- `cmd-1` through `cmd-9` select a tab by position. `ctrl-1` through `ctrl-9` open a project by position in the sidebar.
- `cmd-w` closes New session, a closable panel tab or a tab in a plain space. It closes the panel tab when your last
  click was in the right panel. Closing New session returns to the project's previous conversation or, if none is
  running, its Overview. It does not close a running top-level session.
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

Settings > Look > Marks (`settings.json` `layouts.vibest.space_marks`, as in herdr's own layout) marks projects and
spaces with a color dot (default) or a colored square with letters; a project's favicon is looked for and shown only in the letter style.
The layout is titled Vibest in herdr-app's layout list.

## Layout

```
root (row, padding 0 4)
├─ sidebar (column, 256 px, 208 to 480 px)
│  ├─ sidebar-header   vibest-sidebar-header: the sidebar toggle beside the traffic lights
│  ├─ sidebar-lists    vibest-sidebar: one scrolling list. Projects (merged by repository) and Spaces
│  │                   (herdr spaces for quick terminals) are two parts of it
│  └─ sidebar-footer   vibest-sidebar-footer: settings
└─ workspace-frame (column): the workspace, then sidebar-keys and topbar-keys, 0 px copies of vibest-sidebar and
   │                    vibest-topbar that take their commands and draw nothing
   └─ workspace (stack: one view shows)
      ├─ project-view (row)   a project's conversations
      │  ├─ workspace-main (column, at least 320 px)
      │  │  ├─ chat-tabs      vibest-panel-tabs: only when the chat is the full-screen tab
      │  │  ├─ topbar         vibest-topbar: the project's tabs, the new-tab menu, panel toggles
      │  │  └─ main (stack)   terminals | start | project-home (vibest-start)
      │  └─ right-panel (column, 7/12 of the workspace by default, at least 364 px)
      │     ├─ right-tabs     vibest-panel-tabs
      │     └─ right-body (row)
      │        └─ right-stack changes (vibest-changes) | prs (vibest-prs) | files (vibest-files) | agents (vibest-agents)
      ├─ space-view (column)  a herdr space
      │  ├─ space-topbar      vibest-space-tabs: the space's tabs, window buttons
      │  └─ space-body        space-terminals: the shown tab's terminals
      └─ hub-view (column)    vibest-hub: the Attention or Automation page, across every project; Attention lists items
                              by project and draws the chosen item's context and its A2UI form, which answers it;
                              Automation lists automations by project (active, then paused, then done); a click draws
                              the chosen one's trigger, prompt or CodeMode code, last run output and saved state
```

Projects and spaces are two views of the workspace, never mixed (the sidebar's Attention and Automation rows open a
third, `hub-view`, over either): `project-view` has the project's conversations as
tabs (vibest sessions only: a plain terminal belongs to a space), the start page and the right panel;
`space-view` has the space's own tabs and its terminals, and nothing of a project. They look the same (the same tab
pills and cards), and share no top bar code. Which one shows follows
the space herdr is in (`viewMode` in `src/shared/session-ui.ts`): the space that holds project conversations, or the
start page, shows `project-view`; any other space shows `space-view`, whatever runs in its terminals. The top bar of
the view that shows switches the stack (`followView`); a view that does not show does not render, so the sidebar's
Projects list also takes the queued project actions.

Closing a tab does not delete the session. To reopen a stopped local root conversation, run
`vibest ls --stopped` in an hc terminal in the project directory, then `vibest --resume <id>`. To read its latest
reply without restarting it, use `vibest result <id>`. Opening a project with no running conversations shows its start page.

The terminal area and right panel are separate rounded cards with a 4 px gap. The native layout follows
`PANE_CARD` and `PANE_SPLIT` in `src/shared/tokens.ts`. The panel tab bar has no line below it. The selected tab has
a filled background. The file toolbar and explorer use one theme-coloured hairline each. Only the two inner edges
are draggable: the sidebar's edge facing the workspace and the right panel's edge facing it. The window's own edges are
padding, not dividers. Dragging resizes within each node's `min` and `max`, and herdr-app remembers the width in
`layouts/.state/vibest.json`. No mod calls `layout.set`, which would clear that memory. `vibest-context-menu`,
`vibest-new-menu` and `vibest-panel-menu` are overlays the other mods open.

## Mods

- `src/mods/<name>/index.ts` is the mod's entry and builds to `dist/mods/<name>/main.js`; nothing else is an entry.
- A mod imports only from its own folder and `src/shared/`; `src/shared/` imports nothing from `src/mods/`; there are
  no cycles. `mod-folders.test.ts` checks these rules, and that every mod folder has an `index.ts` and a `mod.json`.
- In a mod, `index.ts` reads herdr or vibest and keeps the view's state, the data modules turn what was read into
  plain values and import nothing from gpui (their tests sit beside them), and `view.ts` draws.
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

## vibest data

Live vibest state comes from one connection to vibestd's event stream (`GET /api/event`), held by `topbar-keys`, which is
shown on every page (`startFeed` in `src/shared/vibest-source.ts`). It publishes the state as the herdr shared values
`vibest.environment.state` (projects, sessions, environments), `vibest.environment.harnesses` (each environment's harnesses), `vibest.environment.issues`
(the latest issue rows), `vibest.environment.replies` (each session's latest turn-end reply), `vibest.attention` (every environment's
open attention items), `vibest.hub` (every environment's automations) and `vibest.hub-counts` (the two numbers the
sidebar shows). The other mods read those values. The owner writes each value once when it starts and then only when that part changed (`VibestFeed.set` in
`vibest-feed.ts`): herdr-app saves every shared value again on each write.
Before applying events, the owner reads `environment.list`: the top-level `environmentId` identifies the local daemon,
even with no projects, and `data` lists only peers. Each event carries its source `environmentId`. Sessions are keyed by
`(environmentId, sessionId)`; environment names are display labels and need not be unique.
On each `server.connected`, the owner reads that source's lists through vibestd (`project.list`, `session.list`,
`session.status`, `harness.list`, `attention.list`, `automation.list` and, locally, `server.ping`). While a read is in
flight, the owner buffers the source's updates and replays them in order after the lists (`ListOrder` in
`watch-state.ts`); `attention.updated`, `automation.updated` and `automation.removed` rows keep the Attention and
Automation counts and pages current (`hubEvent` in `hub-data.ts`). Nothing polls.
The vibestd home is `home` in `vibest.json` in the herdr-app home, or `~/.vibest`.

On reload the app rebuilds its view from vibestd; it does not replay old launch requests. An empty daemon shows
no projects or tabs. Tab selections from before protocol 63 used machine names rather than environment IDs. The app
leaves those values untouched and starts new caches under `vibest.environment.*`.

Projects with an identity for every repository keep their marks and recent order. For a directory with no repository,
or with any repository missing an identity, the key changes from a machine name and directory to an environment ID
and directory. Old marks and recent entries for these projects stay stored but no longer match. Opening a directory
again records its new key in the recent list; it does not restore the old mark.

When the owner starts, it publishes the stored state with the note "Connecting…" and clears the note once the first
lists are applied. After a lost connection it tries again every 3 seconds. Every request carries the protocol number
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
Unstaged (new files included) and the branch's commits ahead of its base: local `main`, else `origin`'s default
branch, else `origin/main`; without any of them the panel says the comparison is unavailable. While files change in a
checkout on this machine, the panel reads it again every 2 to 3 seconds.

Overview, Files, Changes and PRs read git, folders and GitHub only while their tab is on screen and the window is visible
(`panelShows` in `panel-tabs.ts`); Spaces reads git and the machines only while the window is visible, and notes which
repositories on this machine changed meanwhile. When a tab or the window comes back, whatever is due or has changed is
read at once.

The Agents panel reads the shown project's issues, project info (`issue.list`, `project.current`) and notes when the
shown project changes, one of the panel's own tabs is opened, the project itself changes, or the connection to vibestd
comes back. A session that starts, changes or ends reads nothing. `issue.updated` rows from the stream are applied to
the issues read, and Overview takes the open attention items from `vibest.attention`. Notes edited while the Notes tab is
open appear when the tab is opened again. The Issues tab lists only issues and its badge counts open issues.

Library lists the project folder returned by `project.current` on its own machine: notes, preferences, artifacts and
memory. It shows the five most recently modified files above a tree sortable by name, size or modification time.
Markdown previews omit YAML front matter. Source shows the original text. Library excludes session storage and scratch files.
Files browses the workspace instead. The same viewer opens files from either source, with sibling menus in the
breadcrumb and a Preview/Source switch for Markdown. The first time this layout loads, each project starts with the
default tabs: the former shared panel selection did not record which project owned its open files.

Notes asks `project.current` for the project folder and
reads `<folder>/notes.md` through herdr, locally or using the hc machine alias for the project's environment.
The local vibestd forwards requests for issues, attention and the project folder to the selected environment.
The panel reads a project only while the live stream lists it there and the project's machine has returned its lists
(`mayRead` in `panel-data.ts`): not while the shared state has a note (connecting, disconnected or refused). A machine
that cannot be reached returns none, so the panel asks once and says that it could not load. vibestd answers
`ProjectNotFound` for a directory it has no project for and records nothing.

Projects merge across machines as a view only (`project-groups.ts`): the key is each repository's identity, so a fork
stays apart from its upstream; a project with several repositories uses all of them; one without a remote stays on its
own (`environment:environmentId:directory`). This computer comes first and is where a click on the project goes.

Other environments' projects arrive through the local vibestd (`vibest environment add`); vibestd connects and
reconnects them on its own. The Projects sidebar reads only `environment.list`: it shows each environment that is neither
connected nor offline with the state vibestd reports (`machine-links.ts`) and, for one that needs a login, the command to run.
It never reads herdr's machines or adds an environment itself. The rows show only while the event stream is live.

## Build, test, install

```sh
pnpm --filter vibest-herdr-app-layout build   # src/ to dist/
pnpm --filter vibest-herdr-app-layout test    # the tests beside the code, and the mod folder rules
pnpm --filter vibest-herdr-app-layout check   # herdr-app check on every dist/mods/*/ folder
```

Each vibest release carries these mods as `vibest-herdr-app-layout-<version>.tar.gz`, built from the same commit as its
vibestd and listed in the release's `SHA256SUMS`. vibest's installers never touch the herdr-app home.

Updating: when vibestd refuses the mods' protocol, the sidebar footer shows an Update layout button next to Settings.
It reads `vibest --version`, downloads that release's archive and `SHA256SUMS`, checks the checksum, replaces every
`vibest-*` mod, `vibest.*` layout and `vibest-*` theme in the herdr-app home whole, deletes the ones the archive no
longer has and merges the archive's `keys.json` keeping your bindings; herdr-app reloads the mods. It never touches
`settings.json` or anything not named vibest. So copy a vibest mod under a name that does not start with `vibest`
before customising it.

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
first lines of the newest reply. The switcher hands the pick to `vibest-sidebar` through the shared values
`vibest.switcher-open`, `vibest.switcher-steps` and `vibest.project-switch` (`switcher-signal.ts`).

To switch to the next layout on macOS, press `cmd-shift-l`. To remove the layout, delete the copied files.
