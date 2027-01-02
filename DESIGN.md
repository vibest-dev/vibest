---
version: alpha
name: Vibest
description: Quiet neutral surfaces after coss ui, with rounded panes and the terminal at the centre.
coss: 30e2d2bc4fdfa71087dd9d14cb309323023e7fd2
omitted:
  - section: motion
    reason: The times and springs of the desktop client stay in packages/desktop/crates/ui/src/motion.rs.
colors:
  light:
    background: "#ffffff" # follows
    canvas: "#fafafa" # ours
    sidebar: "#f4f4f4" # differs: the rows on it are lighter than it
    card: "#ffffff" # follows
    popover: "#ffffff" # follows
    raised: "#ffffff" # ours
    muted: "#0000000a" # follows
    accent: "#0000000a" # follows
    selected: "#0000000f" # differs from accent: what is chosen must not look like what is under the pointer
    pressed: "#00000010" # ours
    border: "#00000014" # follows
    pane_border: "#00000018" # ours
    input: "#0000001a" # follows
    ring: "#a1a1a1" # follows
    control_border: "#8f8f8f" # ours, differs from input: an empty checkbox, radio or switch needs 3:1 on a pane
    foreground: "#262626" # follows
    muted_foreground: "#686868" # follows
    dim: "#737373" # ours
    primary: "#262626" # follows
    primary_foreground: "#fafafa" # follows
    destructive: "#fb2c36" # follows
    destructive_foreground: "#c10007" # follows
    warning: "#fe9a00" # ours, follows warning
    success: "#00bc7d" # ours, follows success
    link: "#0969da" # ours
    link_foreground: "#ffffff" # ours
    working: "#1447e6" # ours, follows info-foreground
    blocked: "#bb4d00" # ours, follows warning-foreground
    done: "#007a55" # ours, follows success-foreground
    idle: "#71717b" # ours
    unknown: "#9f9fa9" # ours
    issue: # ours
      backlog: "#8a8f98"
      todo: "#6b6f76"
      in_progress: "#b7950b"
      in_review: "#2f9e6a"
      blocked: "#d64545"
      done: "#5e6ad2"
      canceled: "#7c8594"
    terminal: # ours
      foreground: "#1f2328"
      selection: "#d1d6dd"
      cursor: "#26384e"
      black: "#000000"
      red: "#cd3131"
      green: "#107c10"
      yellow: "#949800"
      blue: "#0451a5"
      magenta: "#bc05bc"
      cyan: "#0598bc"
      white: "#555555"
      bright_black: "#666666"
      bright_red: "#cd3131"
      bright_green: "#14ce14"
      bright_yellow: "#b5ba00"
      bright_blue: "#0451a5"
      bright_magenta: "#bc05bc"
      bright_cyan: "#0598bc"
      bright_white: "#a5a5a5"
  dark:
    background: "#141414" # follows
    canvas: "#111111" # ours
    sidebar: "#111111" # follows
    card: "#191919" # follows
    popover: "#1d1d1d" # follows
    raised: "#1d1d1d" # ours
    muted: "#ffffff0a" # follows
    accent: "#ffffff0a" # follows
    selected: "#ffffff14" # differs from accent: what is chosen must not look like what is under the pointer
    pressed: "#ffffff0d" # ours
    border: "#ffffff0f" # follows
    pane_border: "#ffffff24" # ours
    input: "#ffffff14" # follows
    ring: "#737373" # follows
    control_border: "#737373" # ours, differs from input: an empty checkbox, radio or switch needs 3:1 on a chosen row
    foreground: "#f5f5f5" # follows
    muted_foreground: "#999999" # differs: 4.5:1 on a chosen row too
    dim: "#8a8a8a" # ours
    primary: "#f5f5f5" # follows
    primary_foreground: "#262626" # follows
    destructive: "#fb414a" # follows
    destructive_foreground: "#ff6467" # follows
    warning: "#fe9a00" # ours, follows warning
    success: "#00bc7d" # ours, follows success
    link: "#2f81f7" # ours
    link_foreground: "#ffffff" # ours
    working: "#51a2ff" # ours, follows info-foreground
    blocked: "#ffb900" # ours, follows warning-foreground
    done: "#00d492" # ours, follows success-foreground
    idle: "#a1a1a1" # ours
    unknown: "#737373" # ours
    issue: # ours
      backlog: "#bec2c8"
      todo: "#e2e2e2"
      in_progress: "#f2c94c"
      in_review: "#4cb782"
      blocked: "#eb5757"
      done: "#5e6ad2"
      canceled: "#95a2b3"
    terminal: # ours
      foreground: "#e6edf3"
      selection: "#2d3340"
      cursor: "#b4cbff"
      black: "#000000"
      red: "#cd3131"
      green: "#0dbc79"
      yellow: "#e5e510"
      blue: "#2472c8"
      magenta: "#bc3fbc"
      cyan: "#11a8cd"
      white: "#e5e5e5"
      bright_black: "#666666"
      bright_red: "#f14c4c"
      bright_green: "#23d18b"
      bright_yellow: "#f5f543"
      bright_blue: "#3b8eea"
      bright_magenta: "#d670d6"
      bright_cyan: "#29b8db"
      bright_white: "#e5e5e5"
typography:
  xs: { fontFamily: Geist, fontSize: 12px, fontWeight: 400, lineHeight: 16px } # follows
  xs_medium: { fontFamily: Geist, fontSize: 12px, fontWeight: 500, lineHeight: 16px } # follows
  sm: { fontFamily: Geist, fontSize: 14px, fontWeight: 400, lineHeight: 20px } # follows
  sm_medium: { fontFamily: Geist, fontSize: 14px, fontWeight: 500, lineHeight: 20px } # follows
  sm_mono: { fontFamily: JetBrains Mono, fontSize: 14px, fontWeight: 400, lineHeight: 20px } # differs: the font of the Herdr app
  sm_prose: { fontFamily: Geist, fontSize: 14px, fontWeight: 400, lineHeight: 22px } # differs: an answer has many lines
  base_semibold: { fontFamily: Geist, fontSize: 16px, fontWeight: 600, lineHeight: 24px } # follows
phone: # ours
  title: { fontSize: 20px, fontWeight: 600, lineHeight: 25px }
  text: { fontSize: 17px, fontWeight: 400, lineHeight: 22px }
  label: { fontSize: 17px, fontWeight: 500, lineHeight: 22px }
  prose: { fontSize: 17px, fontWeight: 400, lineHeight: 24px }
  code: { fontSize: 15px, fontWeight: 400, lineHeight: 20px }
  small: { fontSize: 15px, fontWeight: 400, lineHeight: 20px }
  group: { fontSize: 15px, fontWeight: 500, lineHeight: 20px }
rounded:
  xs: 4px # follows checkbox.rounded
  sm: 6px # follows
  md: 8px # follows
  lg: 10px # follows
  xl: 14px # follows
  2xl: 16px # follows
spacing:
  0.5: 2px # follows
  1: 4px # follows
  1.5: 6px # follows
  2: 8px # follows
  3: 12px # follows
  4: 16px # follows
  6: 24px # follows
  size:
    icon: 16px # follows button.icon
    icon_sm: 14px # follows button-xs.icon
    icon_xs: 12px # ours
    bar: 40px # ours
    toolbar: 36px # ours
    dot: 6px # ours
    tile_sm: 18px # ours
    tile: 22px # ours
    tile_lg: 36px # ours
    popover: 320px # ours
    list: 320px # ours
    read: 760px # ours
borders:
  line: 1px # ours
  focus: 2px # ours
  pane: 0.7px # ours
shadows:
  pane: "0 2px 12px #00000016" # ours
  control: "0 1px 2px #0000000d" # follows button.shadow
  row: "0 1px 4px #0000002e" # ours
  float: "0 10px 15px -3px #0000000d, 0 4px 6px -4px #0000000d" # follows menu-popup.shadow
  tooltip: "0 4px 6px -1px #0000000d, 0 2px 4px -2px #0000000d" # follows tooltip.shadow
opacity:
  disabled: 0.64 # follows button.disabled
  scrim: 0.32 # follows dialog-backdrop.scrim
  dialog_footer: 0.72 # follows dialog-footer.fill
  tint_light: 0.08 # follows badge.tint-light
  tint_dark: 0.16 # follows badge.tint-dark
  alert_border: 0.32 # follows alert.border
  alert_fill: 0.04 # follows alert.fill
  alert_default_dark: 0.32 # follows alert.default-dark
  bubble_own: 0.12 # ours
  jump_popover: 0.9 # ours
  sidebar_active_dark: 0.12 # ours
  sidebar_hover_light: 0.67 # ours
  sidebar_group_light: 0.045 # ours
components:
  pane:
    gap: "{spacing.1.5}" # ours
    handle: "{spacing.2}" # ours
    rounded: 12px # ours
  button-xs:
    height: 24px # follows
    rounded: "{rounded.md}" # follows
    padding: "{spacing.2}" # follows
    icon: "{spacing.size.icon_sm}" # follows
  button-sm:
    height: 28px # follows
    rounded: "{rounded.lg}" # follows button.rounded
    padding: 10px # follows
    typography: "{typography.sm_medium}" # follows button.typography
  button:
    height: 32px # follows
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.3}" # follows
    icon: "{spacing.size.icon}" # follows
    typography: "{typography.sm_medium}" # follows
  button-icon-xs:
    size: 24px # follows
    rounded: "{rounded.md}" # follows
    icon: "{spacing.size.icon_sm}" # follows
  button-icon-sm:
    size: 28px # follows
    rounded: "{rounded.lg}" # follows button.rounded
    icon: "{spacing.size.icon}" # follows button.icon
  button-icon:
    size: 32px # follows
    rounded: "{rounded.lg}" # follows button.rounded
    icon: "{spacing.size.icon}" # follows button.icon
  tab:
    height: 28px # ours
    minWidth: 128px # ours
    maxWidth: 200px # ours
    rounded: "{rounded.md}" # ours
    padding: "{spacing.2}" # ours
    typography: "{typography.sm_medium}" # ours
  tab-close:
    size: 20px # ours
    rounded: "{rounded.xs}" # ours
  segmented-control:
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.0.5}" # follows
  segmented-control-item:
    height: 26px # follows
    rounded: "{rounded.md}" # follows
    padding: "{spacing.2}" # follows
    typography: "{typography.sm_medium}" # follows
  segmented-control-form-item:
    height: 30px # follows
    padding: 10px # follows
  list-row:
    height: 28px # ours
    twoLines: 52px # ours
    rounded: "{rounded.md}" # ours
    padding: "{spacing.2}" # ours
    typography: "{typography.sm}" # ours
  sidebar-menu-button:
    height: 32px # follows
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.2}" # follows
    typography: "{typography.sm}" # follows
  sidebar-menu-sub-button:
    height: 28px # follows
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.2}" # follows
  menu-popup:
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.1}" # follows
  menu-item:
    height: 28px # follows
    rounded: "{rounded.sm}" # follows
    padding: "{spacing.2}" # follows
    typography: "{typography.sm}" # follows
  dialog-popup:
    width: 512px # follows
    smallWidth: 384px # ours
    top: 70px # ours
    rounded: "{rounded.2xl}" # follows
    padding: "{spacing.6}" # follows
    title: "{typography.base_semibold}" # differs: ours keep title size 16
  dialog-footer:
    paddingX: "{spacing.6}" # follows
    paddingY: "{spacing.4}" # follows
    gap: "{spacing.2}" # follows
  command-popup:
    width: 576px # follows
    rounded: "{rounded.2xl}" # follows
  input:
    height: 32px # follows
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.3}" # follows
    typography: "{typography.sm}" # follows
  composer:
    height: 44px # ours
    rounded: "{rounded.xl}" # follows
    padding: "{spacing.2}" # follows
  checkbox:
    size: 16px # follows
    rounded: "{rounded.xs}" # follows
  radio:
    size: 16px # follows
  switch:
    thumb: 16px # follows
    padding: 1px # follows
  card:
    rounded: "{rounded.2xl}" # follows
    padding: "{spacing.6}" # follows
  panel-card:
    rounded: "{rounded.lg}" # ours
    padding: "{spacing.2}" # ours
  chat-bubble:
    rounded: "{rounded.2xl}" # ours
    tail: "{rounded.md}" # ours
    paddingX: 14px # ours
    paddingY: 10px # ours
  alert:
    rounded: "{rounded.xl}" # follows
    paddingX: 14px # follows
    paddingY: "{spacing.3}" # follows
  badge:
    height: 18px # follows
    rounded: "{rounded.sm}" # follows
    padding: "{spacing.1}" # follows
    icon: "{spacing.size.icon_xs}" # follows
    typography: "{typography.xs_medium}" # follows
  kbd:
    height: 20px # follows
    rounded: "{rounded.xs}" # follows
    padding: "{spacing.1}" # follows
    typography: "{typography.xs_medium}" # follows
  toast:
    width: 360px # follows
    rounded: "{rounded.lg}" # follows
    padding: "{spacing.3}" # follows
  tooltip:
    rounded: "{rounded.md}" # follows
    padding: "{spacing.2}" # follows
    typography: "{typography.xs}" # follows
---

# Vibest design

The one place for the look of Vibest. Every value stands once, above; those of text stand again in the table under Typography,
and a test compares them. The desktop client reads them, and the phone app those of its text; the Herdr layout, the web page
and the rest of the phone app are to follow.

- To change a value, change it above (or in `packages/ui/icons/icons.yaml` for icons) and run
  `pnpm --filter @vibest/ui design`. It writes the constants and colours of the desktop client (`tokens.rs`,
  `palette.rs`), Vibest's two theme files for the client and the Herdr layout, the text sizes of the phone app
  (`type-sizes.ts`), the website tokens, and the icon modules and `packages/ui/icons/LICENSES.md` for every app. Never
  change those by hand: tests compare them.
- The remark after a value says where it stands with [coss ui](https://coss.com/ui): `follows` has coss ui's value, `differs`
  has its own for the reason given, `ours` has no counterpart. The counterpart has the same name, or the one the remark names.
  Follow, unless there is a reason.
- `coss` above is the revision the values were compared with. To compare with a newer one:
  `pnpm --filter @vibest/ui coss <clone of cosscom/ui>`. It lists the followed values that changed, the values that differ and
  whose counterpart changed, and the names that came and went. With `--write` it takes over the first list and
  writes what is generated.

## Overview

Quiet and neutral. The terminal and the conversation carry the colour; the interface around them is grey, white and thin
lines. Panes are rounded sheets on a slightly darker ground. A thing looks like what it does: what can be pressed has a line or
answers to the pointer, what is chosen is filled, what floats has a shadow.

## Colors

| Name                            | For                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| `sidebar`                       | the window behind the panes and the sidebar                                            |
| `canvas`                        | the ground of code in a page; in light also what fades a pane without the keyboard     |
| `background`                    | a pane, the terminal in it, and a field                                                |
| `card`                          | a card, an outlined button                                                             |
| `raised`                        | the field that sends a message                                                         |
| `popover`                       | what floats: menu, dialog, message, tooltip. Always opaque                             |
| `muted`                         | muted surface fill, such as a dialog footer (at `opacity.dialog_footer`)               |
| `accent`                        | a row, tab or button under the pointer; the track of a segmented control               |
| `selected`                      | what is chosen, and nothing else                                                       |
| `pressed`                       | an active filter icon or pressed toggle chip (coss ui `input` at 64%)                  |
| `border`                        | the line of a card, a float, and between two parts of a page                           |
| `pane_border`                   | the outline of a pane, stronger than a line inside one: ground and pane are close      |
| `input`                         | the line of a field and of an outlined button                                          |
| `ring`                          | keyboard focus                                                                         |
| `control_border`                | the line of an empty checkbox or radio; the track of a switch that is off              |
| `foreground`                    | names, text to read                                                                    |
| `muted_foreground`              | facts beside a name, icons, tabs and rows not chosen                                   |
| `dim`                           | placeholders, disabled words, line numbers. Not on a chosen row: too little contrast   |
| `link`, `link_foreground`       | links and search hits only, and the words on such a fill                               |
| `primary`, `primary_foreground` | the one button that is meant to be pressed, and its words                              |
| `destructive_foreground`        | a failure, and the words of what deletes or ends something                             |
| `destructive`                   | the fill of the button that deletes or ends something (white words), and failure icons |
| `warning`, `success`            | status icons and dots for amber ("needs you") and green ("done")                       |
| `blocked`, `working`, `done`    | the state words of an agent. Amber is "needs you", never an error                      |

- One green and one red: added lines and counts take `done`, deleted ones `destructive_foreground`. Changed files are the usual
  case and stay `muted_foreground`. The 16 terminal colours are for the terminal and for code.
- A tint is the colour at `opacity.tint_light` or `opacity.tint_dark`.
- Words keep a contrast of 4.5:1 on their base grounds (state words `blocked` and `done` follow coss ui and stay above 4:1 on a chosen light row or open sidebar group); empty checkboxes, radios and switches keep 3:1. The word in a badge repeats
  its icon and may be fainter.

A person's theme file for the desktop client has names of its own, which stay: `chrome` is `sidebar`, `surface` is `card`,
`hover` is `accent`, `muted` is `muted_foreground`, `accent` is `link`, `solid` is `primary`. They are translated where the file
is loaded. `muted`, `pane_border`, `pressed`, `ring`, `control_border`, `destructive`, `destructive_foreground`, `warning` and `success` are not in it: they are Vibest's under every
theme. A theme whose `selected` equals its `background` is read as if it did not name `selected`.

## Typography

Geist, and JetBrains Mono for code. Three questions decide the size of a text, the first that is answered with yes. The page it is
on never changes the answer, and the name of a thing is the strongest word of its row.

1. Does it say what the whole page or window is? 16. The sentence right under it is 14.
2. Is it a fact about a thing, or does it explain one, whose name stands right above or beside it? 12, in grey, over as many
   lines as it needs.
3. Is it such a name, the words of a button, or a sentence that is read for itself? 14.

| Rank          | Style           | Size / line | Weight | Colour                                                          | On                                                                                                            |
| ------------- | --------------- | ----------- | ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Title         | `base_semibold` | 16 / 24     | 600    | `foreground`                                                    | page, also one about a question; dialog, item, issue, pull request, empty page; the first heading of Markdown |
| Text          | `sm`            | 14 / 20     | 400    | `foreground`, or `muted_foreground`                             | name of a thing; text of a dialog, a banner, an empty page; an error or a reason that stands alone            |
| Label         | `sm_medium`     | 14 / 20     | 500    | `foreground`                                                    | words of a button, tab, title of a card or a message, the text of a question an agent asks                    |
| Several lines | `sm_prose`      | 14 / 22     | 400    | `foreground`                                                    | answers and Markdown; its other headings and what is bold are 600                                             |
| Code          | `sm_mono`       | 14 / 20     | 400    | `foreground`                                                    | code, a diff and a terminal, beside text of 14                                                                |
| Explanation   | `xs`            | 12 / 16     | 400    | `muted_foreground`, that of an error, `foreground` in a tooltip | line under a setting, a field, a choice, a menu row, a machine, a button; tooltip                             |
| Fact          | `xs`            | 12 / 16     | 400    | `muted_foreground`, or that of the state                        | age, machine, count, folder, number, state in a word, who asked or started it                                 |
| Group         | `xs_medium`     | 12 / 16     | 500    | `muted_foreground`, or that of the state                        | heading of a group, badge, key cap                                                                            |

- The name of an agent is `sm` on a row of its own, and `xs` where it only says whose something is.
- Code beside `xs` is `xs` in JetBrains Mono, such as the short name of a commit.
- A heading that says a state has its colour: "1 waiting for you" is `blocked`.
- Words that find no room get fewer, or an icon with a tooltip; they do not get smaller.
- A weight does not mark what is chosen: a name would change its width. Two weights in a line at most.

### On the phone

The phone app asks the same questions and has the same ranks, in the system's font and in sizes of its own, `phone` above. They
are larger because a phone is read at arm's length, where 14 is small: iOS sets text at 17, and 20 and 15 stand to it as 16 and
12 stand to 14.

| Size | For                            | Styles                                                                    |
| ---- | ------------------------------ | ------------------------------------------------------------------------- |
| 20   | Title                          | `title`                                                                   |
| 17   | Text, Label, Several lines     | `text`, `label`, `prose`                                                  |
| 15   | Explanation, Fact, Group, Code | `small` and `group`, both in the grey unless a state has a colour; `code` |

- `code` is as small as a fact, also inside a sentence: at 17 too little of a line would stand on a phone.
- All follow the text size the reader has set in the phone. Where there is no room a view limits how far, but never stops it.
- What the system draws keeps the system's sizes: the bar with the title of a page, the bar of tabs, the switch on iOS. In that
  bar the name of an agent is `label`.

## Layout

The steps of `spacing`, and nothing between them.

- There is one gap in the window, `pane.gap`, `1.5`: around it, between panes, and on both sides of the rows and cards of the
  sidebar. The resize handle spans `2` across the gap. While the sidebar floats it has an edge of its own, and its rows stand
  `1.5` inside that too. What stands in a pane begins `2` from its edge; words, and all of a page to read, begin `4`.
  A page to read, such as a question, an issue, notes, a Markdown file or a settings page, is a column in the middle of its
  place, as wide as a conversation (`size.read`); the bar over it stays at the edges.
- A question opens in the Attention tab of its project's panel (never beside a list; other questions sit behind the "N of M" button at the right) or on the Attention page of all projects (beside its list from 860 points wide, behind the button below that); anything linked in it opens in place below the top row while the question floats as a card (at most 640 wide, 16 from foot and sides, radius `2xl`) folded to one line showing its title over its foot, with small thumbnails (56 by 40) above it when a question links two or more things. Other items open as a tab or in place with a back button.
- `1` between icon buttons, tabs, rows with a fill, and cards one under the other; `2` between buttons with words, between an
  icon or a box and its words, and between cards side by side; `4` between parts, `6` between groups of a page. Buttons with
  words that have no room go to the next line whole.
- A page of one thing, such as an issue, a pull request or a run, begins with a bar as high as `toolbar`; its title and the facts
  about it, in `xs`, follow `1` apart.
- An icon button stands the same distance from every edge of what holds it: `1` in a tab or a row, `2` in a bar or a card.
  Whatever starts a bar without a button box stands as far from the left as centring puts it from the top.
- A bar at the top of a pane or sheet has `pane.gap` above and below its tabs and buttons, and the page beneath clips at the lower edge of the bar.
- The button of the sidebar has `3` on both sides: to the last traffic light, and to what stands after it.
- Words in one row stand on its middle; a fact in `xs` beside a title of `base_semibold` stands on the title's base line, for there
  the middle is seen to be another.
- What stands under each other shares its left edge. On a page to read these are words, badge, button, card and the field of the
  chosen tab alike, as in coss ui. The ground of a row is around its words, `2` outside that edge. A thing that has a ground only
  under the pointer hangs out by its padding, so that its word or icon is on the edge.
- A list beside its content has no line, its edge is dragged, and both begin at the same height.

## Icons

One icon belongs to one of three kinds, never mixed:

- **Things** (agent, file, page, picture, pull request, issue, note, folder, computer, terminal): a mark on a coloured tile.
- **Actions and places** (button, menu, sidebar entry, panel entry): a line icon of Hugeicons in one colour.
- **States**: a colour with a word. The status sign at the start of an issue row says its progress and stays.

No tile on a button, and no line icon on a coloured tile.

- **Tiles.** One card everywhere: `18` in rows and running text, `14` beside `12` text, `36` in cards; the corner is 28% of
  the side. A tile's colour names the kind, never a state; pull requests and GitHub issues keep GitHub's four and two colours.
- **Marks.** Others' marks keep their shape. A mark that is a square itself (TypeScript, JavaScript, CSS) fills the tile;
  others stand in its middle. Vibest's own marks are the Hugeicons pictures of the line icons, filled; a thing whose place
  already has a line icon uses that same picture.
- **Lines.** Line icons are `icon`; `icon_sm` in a `button-xs` and beside `xs` text. They are of Hugeicons, stroke rounded,
  and their line is 1.4 at 16, which is 2.1 of 24 points. On the phone, buttons keep the system's symbols (SF Symbols on iOS,
  Material Symbols on Android), mapped in the same index.
- **Alignment.** An icon before words in a list, a letter or a chevron too, stands in the middle of a place as wide as `icon`,
  so the words of all rows begin on one line. Where rows with a program's tile stand among them the place is as wide as that
  tile.
- **One index.** Every action icon and thing lives in `packages/ui/icons/icons.yaml`, with its picture in `lines/`, `marks/`
  or `programs/`. Running `pnpm --filter @vibest/ui design` fetches any missing Hugeicons line icon at stroke 2.1 and writes
  the modules for desktop, Herdr layout, phone, web, and `packages/ui/icons/LICENSES.md`.
- **Choosing or adding one.** Look in `packages/ui/icons/icons.yaml` by meaning first. If none fits, add an entry naming a
  Hugeicons picture and run `pnpm --filter @vibest/ui design`; draw nothing by hand.

## Behaviour

What a page does when it is used. Each of these was decided after it had been built another way.

- **A press changes only what it is about.** List, head, title and tabs keep their place, and nothing disappears because of
  it: people lose where they were. Not: opening a file hides the list.
- **The program never splits a pane; only the person does.** A pane it adds squeezes theirs.
- **The question is the page.** What there is to look at opens in place, and the question stays one press away. Not: the
  preview first and the question in another tab.
- **What an agent wrote is shown whole and in its order.** No field is pinned, nothing is collected out of the words.
- **One control for one thing.** Not: a plus on every row, or two buttons that do the same.
- **What is alone is no group.** One agent in a project has no frame, count or arrow around it.
- **Where something can be done, there is the button.** A newer version or a stopped program is no error. Not: a red line
  with a command to copy.
- **Nothing is called "Unknown".** What the program does not know it leaves out.
- **What is wider than its place scrolls by itself**, such as a table or code. It is never cut.
- **The same thing has the same icon and the same word everywhere.** One place in the code gives both.

## Elevation & Depth

- A line is for what stands in the page: card, field, button. A shadow is for what is above it: `control` under a button and a
  field, `float` under a float. Nothing has only a shadow.
- Floats are opaque. A dialog dims the window by `scrim`, without blur.
- The window can let the desktop through, by the person's setting (0 to 40%, not a theme's). The sidebar does first. With
  "Panes too" the conversation and the right panel do by half of that in dark and by three tenths in light; there
  `muted_foreground` and `dim` are one grey, which moves toward `foreground` by the sidebar's share, and the state colours by
  half of it. Terminals, menus, popovers, dialogs, tooltips, the floating sidebar and the message field stay solid, and
  with "Reduce transparency" everything is. One material view lies behind the whole window.
- The one exception: behind an opened picture the whole window is blurred and dimmed with `background`.
- An outlined button and a field also have a hair at an edge: `accent` at the bottom in light, `border` at the top in dark.
- Panes keep their own thin outline (`pane_border`) and wide soft shadow, whatever coss ui does. No coloured line beside a
  pane.

## Shapes

| Radius         | On                                                          |
| -------------- | ----------------------------------------------------------- |
| `xs`           | checkbox, key, button in a tab                              |
| `sm`           | badge, menu row, card in a column                           |
| `md`           | `button-xs`, tab, row, item of a segmented control          |
| `lg`           | `button-sm` and higher controls, field, card, menu, message |
| `pane.rounded` | pane, following the window corner inside its frame          |
| `xl`           | alert, the field that sends a message, a sheet              |
| `2xl`          | dialog, palette, page card, chat bubble                     |

Corners run parallel: what stands closer than `2` to the edge that holds it takes that radius less the distance, and at least
`xs`. A menu `lg` with `1` around a row: `sm`. A track `lg` with `0.5` around an item: `md`. A tab `md` with `1` around the
button: `xs`. Capsules are only the switch, and dots.

## Components

States, for all of them: under the pointer `accent`; chosen `selected`, pressed `pressed`, both with `foreground`; keyboard focus a `ring`
of `borders.focus` inside the edge; disabled at `opacity.disabled`. A row of a menu, a choice and a field that is disabled has
the 50 % that Rune's kit fixes.

- **Button.** `button-xs` beside text, `button-sm` or `button` when it stands alone. Kinds: solid, outlined, ghost, danger
  (filled). One solid button in a view. Cancel is a ghost.
- **Icon button.** A ghost in `muted_foreground`. Pressed it stays filled. An active filter is a pressed button, not a blue icon.
  Where one thing is shown in two ways, one button leads to the other way and back, always at the same place. Its icon and name
  are of where it leads: "Show chat" over a terminal, "Show terminal" over a chat. The buttons of the sidebar and of the right
  panel are one drawing, mirrored; the strip in it is filled while its side is shown.
- **Tab.** As wide as its icon and words, at most `maxWidth`, then the name is cut. In a full row the widest are cut first, down
  to `minWidth`; then the row scrolls, shows only whole tabs, and the chosen one has its own width again. The chosen one shows its
  close button; on another it lies over the end of the name under the pointer. coss ui has no tabs that close.
- **Segmented control.** Two to four short words that exclude each other. Track `accent`, item `background` with a small shadow in
  light and `selected` in dark, no line.
- **Row of the sidebar.** 4 points apart, 6 around open groups. Tile, or an icon in the place of one, then the name. State words
  end on one line at the right, also inside an open group. Every name is `sm`: the arrow and the frame say what is a
  group. Inside an open group, rows are not indented: tile and name begin on one line with the other rows, and the fill of a row leaves 3 at the sides and bottom. In light the current row is
  `background` with the `row` shadow and a black name; a list leaves it room for that shadow. The row under the pointer is
  `background` at `sidebar_hover_light`, without shadow. Other names are `foreground`, those of ended or unreachable
  sessions `muted_foreground`; an open group is a `border` line filled with black at `sidebar_group_light`. In dark the current row is 12% white.
- **Row of a list.** No gap. Name, folder or fact in `muted_foreground`, counts at the right. Group heading: same height,
  `xs_medium`, its count `1` after it in `xs`, no fill. The rows of coss ui's table are higher; ours are lists of files and agents, where more must fit.
- **Menu.** The words of all rows begin on one line: where one row has an icon, the others keep its place. The line between
  two groups is as wide as the words of a row may be. Checks at the right because the left has icons, the ending action last in
  `destructive_foreground`. What explains a row, a heading and a key are `muted_foreground`. coss ui has the check at the left.
- **Dialog.** One builder. A title, one sentence in `muted_foreground`, and a footer from edge to edge with a `border` line above, a `muted` ground at `opacity.dialog_footer`, padding `24`/`16`, lower corners rounded with the dialog, and buttons at the right. In a low window what stands above the footer scrolls.
- **Field.** Line `input`; focus: the same `ring` as every control; wrong: line `destructive_foreground` and the reason below in
  `xs`. The field of a dialog, a search, a commit and an answer are the same one.
- **Composer.** The field that sends, with a `button-icon` (`32`, radius `lg`) inside.
- **Choice.** Checkbox, radio, switch. Empty ones have a `control_border` line; that of coss ui is `input`, hardly seen.
- **Card.** Page-level cards (`card`) use radius `2xl` and padding `6`; small cards inside narrow panels (`panel-card`) keep radius `lg` and padding `2`. The heading over it begins where its words do, not at its line. In a column
  it stands `1` from the edges. In the chat its words begin `3` from the line at the sides, as in a field.
- **Chat bubble.** The person's messages (`bubble_own`, 12% `foreground`) are borderless bubbles with radius `2xl`, tighter `md` corner on the sender's upper side, and padding `14`/`10`. A message of an agent or of the system is one line that opens, without a fill.
- **Alert.** Failures, warnings, waiting prompts and empty-state notices use radius `xl` and padding `14`/`12`; error and warning alerts tint their border (`alert_border`) and fill (`alert_fill`) from `destructive` or `warning`, while default alerts use `border` and a subtle `input` fill in dark mode.
- **Badge.** Tint and word of one colour, optional icon (`icon_xs`). The state of an agent is a coloured word without a ground.
- **Key cap.** On `accent`, without a line.
- **Message.** At the bottom right, `4` from the window. Its icon has the colour of what happened: `success`, `warning` for a
  warning, `destructive` for a failure.
- **Tooltip.** On `popover` with line and `tooltip` shadow. Its words are `foreground`, as in coss ui: no name stands beside them.
- **Empty page.** `base_semibold`, one line of `sm` in `muted_foreground`, then one button if there is something to do. Centred. A
  list that is only filtered empty says so in one `muted_foreground` line.

## Do's and Don'ts

- Do take a size, colour or text style from here. A number in a view is only for its own measure, such as a column's width: a
  test of the desktop client refuses any other.
- Do add a value here first when none fits, with its reason.
- Don't mark what is chosen in any other way than by its fill. Only the current row of the sidebar also has a shadow, and a
  chosen picture of the window has a ring, since its fill is the theme it shows.
- Don't use colour for decoration, or `link` for a state.
- Don't put a card in a card, or a line around something that is filled.
- Don't blur what is behind a float, except behind an opened picture.
