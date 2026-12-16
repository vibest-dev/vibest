# vibest

vibest's interface for herdr-app. The sidebar lists your vibest projects from every connected machine, with
plain herdr spaces under them. A project's agent conversations are tabs. The middle shows the conversation's
terminal, its replies once the agent stopped, or a start page where you pick a harness. The right panel shows
Changes, Files and Agents (with Overview, Issues and Notes). It needs vibest installed with vibestd running.

![vibest](preview.png)

## What you see

Left to right, on the theme's `chrome` background, with 4px gaps and 2px dividers that are transparent until
hovered (then `muted`); traffic lights at [15, 19]:

- **Sidebar**, 256px (208 to 480): a 41px header with the sidebar toggle, one scrolling list (Projects, then
  Spaces), a 32px footer with settings. A project row shows its mark or favicon, its name and how many
  conversations are working or need you.
- **Project view**: a card (8px radius, 1px `border`, at least 320px) with a 34px top bar of tabs and a body
  padded 6px; beside it a right panel card, 480px (364 to 900), with 34px tabs over Changes, Files or Agents.
- **Space view**, for a plain herdr space: one card with a 34px tab bar over the space's terminals.

Themes `vibest-dark` and `vibest-light` (canvas `#0c0e11` / `#f9f9f9`, accent `#2f81f7` / `#0969da`).

## How it behaves

- Status: a tab shows a dot and a row a label. Working `#51a2ff` ("Working"), blocked `#a3b3ff` ("Needs
  you"), done `#00d492` ("Done"), error in the blocked color; idle shows nothing. Light theme: `#1447e6`,
  `#4f39f6`, `#007a55`.
- Keys (`layout:vibest`): `ctrl-tab` / `ctrl-shift-tab` the project switcher, `cmd-t` new tab, `cmd-n` new
  menu, `cmd-1`…`cmd-9` a tab, `ctrl-1`…`ctrl-9` a project, `cmd-w` close tab, `cmd-shift-w` close pane.
- A conversation keeps its tab after its agent stops; selecting it shows its replies. Closing the last tab
  shows the start page. Attention cards in Agents have Reply and Dismiss.
- When vibest cannot be watched the sidebar shows one of three notes. When vibest refuses these mods'
  protocol ("The vibest mods need updating to match vibest"), an **Update mods** button shows in the sidebar's
  bottom-right corner and updates them in place.
- Only the two inner edges drag: the sidebar's and the right panel's.

## Built from

`layouts/vibest.json` (the node tree above), 14 mods `mods/vibest-*` (all `"place": "none"`: they work only in
this layout), the shipped `changes` mod, `themes/vibest-{dark,light}.json` and `keys.json`. The mods share state
through herdr shared values `vibest.*`.

What it reaches:

- Network: HTTP and an event stream to the local vibestd only, at the address in `vibestd.json`. The Update mods
  button downloads one release archive and `SHA256SUMS` from github.com/vibest-dev/vibest.
- Files outside its folder: `vibest.json` in the herdr-app home, `vibestd.json` in the vibest home (`~/.vibest`),
  a project's `notes.md`, files you open in Files, and a favicon cache under the herdr-app home.
- Programs: `vibest --version` and `sh` with `curl`, `shasum`/`sha256sum`, `tar`, `cp`, `mv`, `rm` (Update
  mods, which writes only `vibest-*` items and `keys.json` in the herdr-app home); `git`, `ls`, `find`, `cp`
  (Files, branch info, favicons); `hc` (machines, labels); `pbcopy`/`wl-copy`/`xclip` and `open` (context menu).
- Links open only when clicked, http(s) only.

## Watch out

- This copy may be older than your vibest. If the sidebar says the mods need updating, click **Update mods**:
  it installs the build that matches your `vibest --version`. Updates always go that way.
- Never add this layout again from herdr.dev to update it, and never rename `vibest-*` items: the layout, keys
  and mods name each other, and a renamed copy breaks.
- Never rebuild it from this recipe; the source is `apps/vibest-herdr-app-layout` in vibest-dev/vibest.
- Copy `themes/` and merge `keys.json` too.
- To customise a mod, copy it under a name that does not start with `vibest`; Update mods replaces `vibest-*`
  items whole.
- Built for herdr-app 0.1.18.

## Done when

- `herdr-app check` passes on every `mods/vibest-*`.
- `layout.switch {name: vibest}` shows the sidebar with the projects `vibest ls` lists, or none yet.
- With a matching vibest no update note shows; with an older copy, Update mods removes it.
- `ctrl-tab` opens the project switcher; starting a session from the start page opens its tab.
