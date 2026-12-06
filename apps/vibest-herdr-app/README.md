# vibest-herdr-app

Vibest's own interface for [herdr-app](https://herdr.dev) **0.1.18**: a layout, two themes and one mod per layout block that herdr-app's shipped mods do not cover. The layout
started from T3 Code's look with a Cursor-style Projects sidebar: herdr spaces are selectable projects in a 256 px sidebar (multi-tab projects expand on demand via a chevron); a 52 px top
bar carries the `project / thread` breadcrumb and branch; the middle is the shown tab's terminals; a right panel holds
Diff (shipped `changes`), Files (shipped `files`) and **Agents**, the vibest sessions of every project.

Private: not published, not part of a release.

## Files

Source lives in `src/`, laid out like the herdr-app home it installs into (`~/.config/herdr-app`, or
`$HERDR_APP_HOME`). `pnpm build` writes that home, ready to copy, into `dist/`, which is gitignored and never committed.

| Path                                                          | What it is                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| `src/layouts/vibest.json`, `src/layouts/vibest.svg`           | the layout and its preview                                     |
| `src/themes/vibest-light.json`, `src/themes/vibest-dark.json` | optional light and dark themes (see Look)                      |
| `src/mods/<name>/`                                            | one mod: `mod.json`, `index.ts`, its other sources and tests   |
| `src/shared/`                                                 | code two or more mods use, with its tests                      |
| `types/herdr-app-0.1.18/`                                     | herdr-app's own `herdr.d.ts` and `gpui-kit.d.ts`, unchanged    |
| `build.ts`                                                    | the build: `src/` to `dist/`                                   |
| `dist/`                                                       | built: `layouts/`, `themes/`, `mods/<name>/{mod.json,main.js}` |

The layout uses herdr-app's shipped pieces wherever they do the job: `workspace-chrome` for the sidebar footer
(Settings, Add machine), `pane` for each terminal card's header (split, zoom, close), `changes` and `files` in the right
panel, `menu`, `picker` and `machine-add`, the commands, and the icons in `mods/workspace-chrome/`. Our mods cover only
what nothing shipped does: the Vibest wordmark, threads nested under their projects, the `project / thread` breadcrumb with
the Agents toggle, and the vibest sessions.

## Look

Like the shipped `main` layout, `vibest` has no look of its own: the person's `settings.json` (and Settings) decides
fonts, sizes, theme, colors and appearance. The vibest themes are optional; pick them in Settings, or set them in
`settings.json`:

```json
"theme": {"light": "vibest-light", "dark": "vibest-dark"}
```

## Layout

```
root (row)
├─ sidebar (column, 256 px)
│  ├─ sidebar-header   mod vibest-sidebar-header: the Vibest wordmark
│  ├─ sidebar-lists (column)
│  │  ├─ projects     mod vibest-projects: vibest projects merged by repository, then machines, then sessions
│  │  └─ spaces       shipped spaces: herdr spaces, for quick terminals
│  └─ sidebar-footer   shipped workspace-chrome (footer): settings, add machine
└─ workspace (row)
   ├─ workspace-main (column, at least 320 px)
   │  ├─ topbar        mod vibest-topbar: breadcrumb, branch, panel toggles, window buttons
   │  └─ terminals     the shown tab's terminals, each card headed by the shipped pane mod
   └─ right-panel (column, 480 px, 364 to 900 px): panel tabs, then changes | files | agents
```

The root and `workspace` rows draw a 4 px divider that shows the accent colour on hover. Dragging it resizes the
sidebar or the right panel within their `min` and `max`, and herdr-app remembers the width in
`layouts/.state/vibest.json`. No mod calls `layout.set`, which would clear that memory.

The top bar's Files, Diff and Agents buttons select that child of `right-panel` and show it; pressing the shown one
hides the panel.

Terminals and the right panel share one grid: `workspace-body` has 8 px padding and an 8 px gap, terminal panes are
cards with an 8 px gap, a 1 px `border` edge and 10 px corners (`lone: true` frames a single pane too), and the
right panel has no frame of its own, because the shipped Diff and Files mods, like the Agents mod, draw that same card.

## Mods

Each of our layout blocks is its own mod, named after its block, in one folder:

- `src/mods/<name>/index.ts` is the mod's entry and builds to `dist/mods/<name>/main.js`; nothing else is an entry.
- A mod imports only from its own folder and `src/shared/`; `src/shared/` imports nothing from `src/mods/`; there are
  no cycles.
  `mod-folders.test.ts` checks these rules, and that every mod folder has an `index.ts` and a `mod.json`.
- In a mod, `index.ts` reads herdr or vibest and keeps the copy's state, the data modules turn what was read into
  plain values and import nothing from gpui (their tests sit beside them), and `view.ts` draws.

| Folder                            | Files                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/mods/vibest-sidebar-header/` | `index.ts`, the wordmark                                                                                 |
| `src/mods/vibest-projects/`       | `index.ts`, `view.ts`: groups from `src/shared/project-groups.ts`, rows per project, machine and session |
| `src/mods/vibest-topbar/`         | `index.ts`, `topbar-state.ts` (breadcrumb, shown panel, sidebar shown), `view.ts`                        |
| `src/mods/vibest-agents/`         | `index.ts`, `view.ts`: every working or blocked session, blocked first                                   |
| `src/shared/`                     | `theme-colors.ts`, `icon-button.ts`, `traffic-lights.ts`, `thread-title.ts`                              |

Types come from herdr-app 0.1.18's own `herdr.d.ts` and `gpui-kit.d.ts`, vendored unchanged in
`types/herdr-app-0.1.18/`; `tsconfig.json` maps `herdr` to the first and uses the compiler options of the
`jsconfig.json` herdr-app writes beside a mod.

All live state comes from vibestd's `Watch` stream (`src/shared/vibest-source.ts`): projects, sessions and machines,
including other machines' projects and sessions, which vibestd mirrors into the same stream. Nothing polls. The Agents
panel reads a project's issues, attention and notes with `vibest issue ls`, `vibest attention ls` and
`vibest project get` when the shown project changes or vibestd reports a change to it; issue and attention changes
reach the stream as a `Project` event. Each read runs with `VIBEST_SESSION_ID`, `VIBEST_AGENT` and
`VIBEST_PROJECT_ID` removed so the CLI acts as the owner.

The mods run in herdr-app's gpui-kit JavaScript: no Node, Effect or `setTimeout`, and a mod cannot import files from
another mod's folder, so `build.ts` empties `dist/`, bundles each `src/mods/*/index.ts` it finds on its own into
`dist/mods/<name>/main.js`, inlining what it uses from `src/shared/`, with `gpui-kit`, `gpui-base` and `herdr` left
external, and copies `layouts/`, `themes/` and each `mod.json` beside them.

## Build, test, install

```sh
pnpm --filter vibest-herdr-app build   # src/ to dist/
pnpm --filter vibest-herdr-app test    # the tests beside the code, and the mod folder rules
pnpm --filter vibest-herdr-app check   # herdr-app check on every dist/mods/*/ folder
```

Install builds, copies `dist/` into the herdr-app home and merges `src/keys.json` into its `keys.json` (new
sections and keys only; a key the person already bound stays theirs and is reported):

```sh
pnpm --filter vibest-herdr-app setup
herdr-app do layout.switch --name vibest
```

In the vibest layout, `ctrl-tab` switches between the two most recently opened projects.

`ctrl-shift-l` switches back to another layout; deleting the copied files removes it.

## vibest data

Projects merge across machines as a view only (`project-groups.ts`, after t3code's `projectGrouping.ts`): the key is
each repository's identity, origin first, so a fork stays apart from its upstream; a project with several repositories
uses all of them; one without a remote stays on its own (`machine:directory`). This machine comes first and is where a
click on the project goes. Machine rows show only when there is more than this machine to tell apart.
