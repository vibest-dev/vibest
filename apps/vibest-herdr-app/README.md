# vibest-herdr-app

Vibest's own interface for [herdr-app](https://herdr.dev) 0.1.18. Not published to npm: each vibest release carries it as
`vibest-herdr-app-<version>.tar.gz`, built from the same commit as its vibestd (see Build, test, install).

## What it shows

- **Projects** on the left: vibest projects from every connected machine. The same repository on several machines
  shows as one project.
- **Spaces** under them: plain herdr spaces for quick terminals.
- **Tabs** at the top: the project's conversations. A conversation keeps its tab after its agent stops; selecting it
  shows the agent's replies with a note that it stopped. Closing the last tab opens the project's start page.
- **The middle**: the conversation's terminal, its replies, or the start page where you pick a harness.
- **The right panel**: Overview, Agents, Issues, Notes, Changes and Files.

A machine that is not connected yet shows under the project list with a Connect action.

All data comes from vibest. The interface never shows vibest's raw error text.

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
| `types/herdr-app-0.1.18/`                                     | herdr-app's own `herdr.d.ts` and `gpui-kit.d.ts`, unchanged  |
| `build.ts`, `pack.ts`                                         | the build (`src/` to `dist/`) and the release asset          |

## Look

Like the shipped `main` layout, `vibest` has no look of its own: the person's `settings.json` (and Settings) decides
fonts, sizes, theme, colors and appearance. The vibest themes are optional; pick them in Settings, or set them in
`settings.json`:

```json
"theme": {"light": "vibest-light", "dark": "vibest-dark"}
```

## Layout

```
root (row, padding 0 4)
├─ sidebar (column, 256 px, 208 to 480 px)
│  ├─ sidebar-header   vibest-sidebar-header: the sidebar toggle beside the traffic lights
│  ├─ sidebar-lists    vibest-sidebar: one scrolling list. Projects (merged by repository) and Spaces
│  │                   (herdr spaces for quick terminals) are two parts of it
│  └─ sidebar-footer   vibest-sidebar-footer: settings
└─ workspace (stack: one view shows)
   ├─ project-view (row)   a project's conversations
   │  ├─ workspace-main (column, at least 320 px)
   │  │  ├─ topbar         vibest-topbar: the project's tabs, the new-tab menu, panel toggles
   │  │  └─ main (stack)   terminals | start (vibest-start) | feed (vibest-feed, an ended session)
   │  └─ right-panel (column, 480 px, 364 to 900 px)
   │     ├─ right-tabs     vibest-panel-tabs
   │     └─ right-body (row)
   │        └─ right-stack changes (shipped) | files (vibest-files) | agents (vibest-agents)
   └─ space-view (column)  a herdr space
      ├─ space-topbar      vibest-space-tabs: the space's tabs, window buttons
      └─ space-body        space-terminals: the shown tab's terminals
```

Projects and spaces are two views of the workspace, never mixed: `project-view` has the project's conversations as
tabs (vibest sessions only: a plain terminal belongs to a space), the start page, an ended session's replies and the right panel;
`space-view` has the space's own tabs and its terminals, and nothing of a project. They look the same (the same tab
pills and cards), and share no top bar code. Which one shows follows
the space herdr is in (`viewMode` in `src/shared/session-ui.ts`): the space that holds project conversations, or the
start page, shows `project-view`; any other space shows `space-view`, whatever runs in its terminals. The top bar of
the view that shows switches the stack (`followView`); a view that does not show does not render, so the sidebar's
Projects list also takes the queued project actions.

A project tab lasts as long as its session, not its terminal (`project-tabs.ts`): vibest closes a session's terminal
when its harness exits and keeps the session, so a stopped root conversation keeps its tab, which can be closed.
Selecting a stopped tab shows `feed` with a note that the agent stopped; the shown stopped session is the herdr shared
value `vibest.environment.stopped-shown` (`stoppedRef` in `session-ui.ts`). When the conversation being watched stops, the top bar
follows it into its feed (`focus-target.ts`); once the session reports a new terminal, the tab moves into it. Closing
the last tab opens `start`.

The root and `project-view` rows draw a 4 px divider that shows the accent colour on hover. Only the two inner edges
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

Types come from herdr-app 0.1.18's own `herdr.d.ts` and `gpui-kit.d.ts`, vendored unchanged in
`types/herdr-app-0.1.18/`; `tsconfig.json` maps `herdr` to the first. The types of what vibestd sends and takes
(event stream items, stored session events, issues, attention items, project info, harness choices, launch and send payloads) come from
`@vibest/protocol` and `@vibest/schema` as type-only imports in `src/shared/`; a mod takes them from there.

The mods run in herdr-app's gpui-kit JavaScript: no Node, Effect or `setTimeout`, and a mod cannot import files from
another mod's folder, so `build.ts` empties `dist/`, bundles each `src/mods/*/index.ts` it finds on its own into
`dist/mods/<name>/main.js`, inlining what it uses from `src/shared/`, with `gpui-kit`, `gpui-base` and `herdr` left
external, and copies `layouts/`, `themes/` and each `mod.json` beside them.

## vibest data

All live state comes from one connection to vibestd's event stream (`GET /api/event`), owned through a lease by whichever
top bar holds it (`WatchOwner` in `src/shared/vibest-source.ts`), which publishes it as the herdr shared values
`vibest.environment.state` (projects, sessions, environments), `vibest.environment.harnesses` (each environment's harnesses), `vibest.environment.issues`
(the latest issue rows) and `vibest.environment.replies` (recent turn-end replies). The other mods read those values.
Before applying events, the owner reads `environment.list`: the top-level `environmentId` identifies the local daemon,
even with no projects, and `data` lists only peers. Each event carries its source `environmentId`. Sessions are keyed by
`(environmentId, sessionId)`; environment names are display labels and need not be unique.
On each `server.connected`, the owner reads that source's lists through vibestd (`project.list`, `session.list`,
`session.status`, `harness.list` and, locally, `server.ping`). While a read is in flight, the owner buffers the source's
updates and replays them in order after the lists (`ListOrder` in `watch-state.ts`). Nothing polls.
The vibestd home is `home` in `vibest.json` in the herdr-app home, or `~/.vibest`.

Before reloading the mods together for protocol 63, save any unsent text: the composer lives in the running view.
On reload the app rebuilds its view from vibestd. An empty daemon shows no projects or tabs. The app neither
replays old launch requests nor sends messages from the old cache. Tab selections and local reply read marks
used machine names, which cannot identify an environment unambiguously. The app leaves those values untouched
and starts new caches under `vibest.environment.*`. This does not mark turns seen in vibestd or change stored sessions
or replies. A stopped root conversation that had an open tab may no longer appear on the project page. To reopen
an unarchived local root, use an ordinary local hc terminal in the project directory. Run `vibest ls --stopped` to find
the full session ID, then `vibest --resume <id>`. To read the latest reply, if any, without restarting the session,
use `vibest result <id>`.

Projects with an identity for every repository keep their marks and recent order. For a directory with no repository,
or with any repository missing an identity, the key changes from a machine name and directory to an environment ID
and directory. Old marks and recent entries for these projects stay stored but no longer match. Opening a directory
again records its new key in the recent list; it does not restore the old mark.

The owner renews the lease every 5 seconds (`LEASE_MS`) and at once when a connection's first lists are applied, so a
view that started just before it may read without waiting for the next renewal; an owner that went quiet is replaced
within about 15 seconds. Every request carries the protocol number the mods were built with (`PROTOCOL` in
`@vibest/schema/version`, a constant-only module), never the one in
`vibestd.json`. A stream that cannot be followed leaves one of three fixed notes (`vibest-model.ts`): vibestd is not
running or not reachable, it refused the mods' protocol, or it refused for another reason; what vibestd wrote in its
answer is never shown. A machine's harness changes come as `harness.updated`.

The reply feed reads the followed session's history once with `experimental.session.log` and adds the turn-end replies
the stream brings after it (`vibest.environment.replies`), deduplicated by event id.

Every call to vibestd goes through `src/shared/vibest-api.ts`: it names each call by its operation id, and a route
table gives the method and path, which typecheck holds equal to that endpoint in `@vibest/protocol` (`DefinedEndpoint`).
A call's params, query, payload and answer take the endpoint's wire (encoded) types, and a call that leaves out the
params or payload its endpoint needs does not typecheck. Requests for a project or session, including
`session.launch`, carry the owner's UUID in `vibest-environment-id`. The mods cannot run the protocol's Effect
client, so the types are type-only and the request is a plain `fetch` (`vibest-source.ts`); the event stream builds
its path from the same table. The vibestd address and token come from `vibestd.json` in the vibestd
home.

The Agents panel reads the shown project's issues, attention items and project info (`issue.list`, `attention.list`,
`project.current`) from vibestd's interface server, naming the project by its id, when the shown project changes,
its tab opens, or its open attention count changes; `issue.updated` rows from the stream are applied to the issues read. Reply and Dismiss go
through `attention.resolve` the same way, Reply with the message.

An attention item that carries a ui (`type: "a2ui"`) is drawn in its card: when the card first shows, the panel reads
`experimental.attention.ui` once and `attention-ui.ts` reads the A2UI messages into what the card draws. It draws only the agreed set
(`COMPONENTS` and `FUNCTIONS` in `@vibest/a2ui/components`) and refuses anything else, a component or function outside
it, an action that is not a reply, and a message other than the one that creates the surface. The data model is copied into tables made with
`Object.create(null)` at every level, and paths read only own properties, so no path reaches `Object.prototype`
whatever its segments are called. Whether a Text would show a
Markdown image is decided on the final string each time the card is drawn, however it was built, since the data changes
as the person types; a ui that would show one is not drawn. A refused or unreadable ui leaves the card as it is without
one, the summary with Reply and Dismiss. Text is Markdown with raw HTML shown as text; a link opens only when the person clicks it, through
`open_url`, which takes only `http` and `https`. Every exit of a ui is a reply: a button sends the message the agent
wrote, filled from what the person picked and typed, with `attention.resolve`, and the card ends like any answered item; once the answer is accepted its buttons stay
disabled until the item leaves the list, so a second press sends nothing.
What the person typed or picked lives in the panel per item until the item ends, so a refresh or a redraw keeps it.
The mods cannot load Effect (herdr-app's JavaScript freezes the built-ins Effect writes to), so the messages are read
by type guards, the one place in the mods where `typeof` is allowed (`.oxlintrc.json`).

Notes asks `project.current` for the project folder and
reads `<folder>/notes.md` through herdr, locally or using the hc machine alias for the project's environment.
The local vibestd forwards requests for issues, attention and the project folder to the selected environment.
The panel reads a project only while the live stream lists it there (`mayRead` in
`panel-data.ts`): not while the shared state is one kept from before the stream delivered (connecting, disconnected,
or no top bar holding the watch lease). vibestd answers `ProjectNotFound` for a directory it has no project for and
records nothing.

Projects merge across machines as a view only (`project-groups.ts`): the key is each repository's identity, so a fork
stays apart from its upstream; a project with several repositories uses all of them; one without a remote stays on its
own (`environment:environmentId:directory`). This computer comes first and is where a click on the project goes.

Other environments' projects arrive through the local vibestd (`vibest environment add`). The Projects sidebar
shows disconnected environments and offers Connect for herdr machines it cannot match (`machine-links.ts`).
The match uses the hc runtime's `here[].as` alias from `environment.list`, not an environment name. Connect uses
`environment.add` with herdr's machine name as the display label and the ssh target `hc machine ls` gives for it.
A machine herdr reaches with its own command (`--via`) has no ssh target, so it cannot be connected from here. The rows show only while the event stream is live.

## Build, test, install

```sh
pnpm --filter vibest-herdr-app build   # src/ to dist/
pnpm --filter vibest-herdr-app test    # the tests beside the code, and the mod folder rules
pnpm --filter vibest-herdr-app check   # herdr-app check on every dist/mods/*/ folder
```

vibest itself never installs or updates these mods. Each vibest release carries them as
`vibest-herdr-app-<version>.tar.gz`, built from the same commit as its vibestd and listed in the release's
`SHA256SUMS`. To install or update them, paste this prompt to your coding agent, or follow it by hand; the sidebar's
"mods need updating" note offers the same prompt with a copy button:

```text
Update vibest's herdr-app mods to match the installed vibest. Run vibest --version; it prints vibest v<version>. Download vibest-herdr-app-<version>.tar.gz and SHA256SUMS from https://github.com/vibest-dev/vibest/releases/download/v<version>/ and check that the archive's SHA-256 is the one SHA256SUMS lists for it; stop if it is not. The herdr-app home is $HERDR_APP_HOME, or ~/.config/herdr-app when that is unset. Unpack the archive into a temporary folder. In the home, replace each vibest item the archive holds (mods/vibest-*/, layouts/vibest.*, themes/vibest-*) whole, writing it under a temporary name beside the old one and renaming it into place, and delete each vibest-* mod, vibest.* layout and vibest-* theme in the home that the archive does not hold. Merge the archive's keys.json into the home's keys.json: keep every binding already there, except one to a vibest-<mod>.<command> whose mod the archive does not hold, and add the archive's sections and keys that are missing; if the home has no keys.json yet, open herdr-app once first. Never touch settings.json or anything not named vibest. To customise a vibest mod, layout or theme, copy it under a name that does not start with vibest first: the next update replaces it.
```

vibest's mods, layout and themes belong to vibest: every update replaces them whole, so copy one under a name that does
not start with `vibest` before customising it. To install a local build instead, run `bun pack.ts <version> <dir>`
and follow the same steps with `<dir>/vibest-herdr-app-<version>.tar.gz` in place of the download. Then:

```sh
herdr-app do layout.switch --name vibest
```

In the vibest layout, holding `ctrl` and pressing `tab` opens the project switcher (`vibest-switcher`): a row of cards,
one per project, most recently opened first, with the previous project picked. `tab` and `shift-tab` move the pick
while `ctrl` stays held; releasing `ctrl` (or `enter`, or a click) opens the picked project, and `escape` closes it
with no change. A card shows the project's name, how many sessions need you, work or wait, the newest session, and the
first lines of the newest reply. The switcher hands the pick to `vibest-sidebar` through the shared values
`vibest.switcher-open`, `vibest.switcher-steps` and `vibest.project-switch` (`switcher-signal.ts`). `ctrl-shift-l`
switches back to another layout; deleting the copied files removes it.
