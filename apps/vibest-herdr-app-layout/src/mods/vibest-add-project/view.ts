import {
  type ChooserAction,
  type ChooserList,
  type ChooserRow,
  displayPath,
  type FolderNote,
  type HostOption,
  type InputKind,
  repoNameFromUrl,
  type SuggestionsState,
} from "@vibest/state/folder-chooser"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { chosenMark } from "@vibest/state/project-mark"
import { h_flex, Input, type InputState, Popover, type ScrollHandle, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, type KeyEvent, svg } from "gpui-kit"

import { chevron, iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, oneLine } from "../../shared/controls.ts"
import { dialogButton, dialogFooter } from "../../shared/dialog-footer.ts"
import { CHROME_ICON, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { appTile } from "../../shared/mark-tile.ts"
import { menuBox, menuItem, menuLabel } from "../../shared/menu.ts"
import type { ProjectTiles } from "../../shared/project-tile.ts"
import { BODY, BODY_LINE, META, TITLE } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import {
  BUTTON_HEIGHT,
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_RADIUS,
  CONTROL_INSET_X,
  DIALOG_HEADER_PAD_B,
  DIALOG_PAD,
  DISABLED_OPACITY,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  RADIUS_SMALL,
  ROW_HEIGHT,
} from "../../shared/tokens.ts"
import { HOST_MENU_CLOSE_ACTION, HOST_MENU_CONTEXT } from "./host-menu.ts"

const TREE_INDENT = 16
const CHEVRON_BOX = 16
const ROW_PAD_X = 8
const TILE_SIZE = 16
const INPUT_HEIGHT = BUTTON_HEIGHT
const HOST_MAX_W = 240
const HOST_MENU_WIDTH = 280
const HOST_MENU_MAX_H = 260
const GO_MAX_W = 300
const NOTE_PAD_L = ROW_PAD_X + CHEVRON_BOX + INLINE_GAP_TIGHT

const noteLeft = (depth: number): number => NOTE_PAD_L + depth * TREE_INDENT

export interface CloningState {
  readonly hostId: string
  readonly url: string
  readonly targetDir: string | null
  readonly progress: string
}

export interface AddProjectViewUi {
  readonly isMac: boolean
  readonly hosts: readonly HostOption[]
  readonly hostId: string
  readonly hostMenuOpen: boolean
  readonly hostMenuMark: string | null
  readonly hostButtonHandle: FocusHandle
  readonly hostMenuHandle: FocusHandle
  readonly hostMenuScroll: ScrollHandle
  readonly there: string
  readonly isLocalMac: boolean
  readonly home: string | null
  readonly forceUrl: boolean
  readonly field: InputState
  readonly fieldText: string
  readonly fieldPlaceholder: string
  readonly listed: ChooserList
  readonly mark: string | null
  readonly say: string | null
  readonly suggestions: SuggestionsState | null
  readonly browseUnsupportedNote: string | null
  readonly homeError: string | null
  readonly cloning: CloningState | null
  readonly cloneError: string | null
  readonly adding: boolean
  readonly listHandle: FocusHandle
  readonly scroll: ScrollHandle
  readonly tiles: ProjectTiles
  projectGroupAt(path: string): ProjectGroup | null
  onHostMenuOpenChange(open: boolean, cx: Context): void
  onHostMenuClose(cx: Context): void
  onHostButtonKeyDown(event: KeyEvent, cx: Context): void
  onHostMenuKeyDown(event: KeyEvent, cx: Context): void
  onHoverHost(hostId: string | null, cx: Context): void
  onSelectHost(host: HostOption, cx: Context): void
  onLeaveUrl(cx: Context): void
  onEnterUrl(cx: Context): void
  onPressRow(row: ChooserRow, doubleClick: boolean, cx: Context): void
  onClose(cx: Context): void
  onSubmit(cx: Context): void
  onKeyDown(event: KeyEvent, cx: Context): void
}

export interface BuiltBody {
  readonly children: readonly Element[]
  readonly childIndex: ReadonlyMap<string, number>
}

const hostChooser = (t: Theme, ui: AddProjectViewUi): Element | null => {
  if (ui.hosts.length <= 1) return null

  const activeHost = ui.hosts.find((host) => host.environmentId === ui.hostId) ?? ui.hosts[0]!
  const disabled = ui.cloning !== null

  const trigger = button("chooser-host-trigger", controlName("Computer", activeHost.label))
    .disabled(disabled)
    .h(BUTTON_SM_HEIGHT)
    .px(BUTTON_SM_PAD_X)
    .gap(INLINE_GAP_TIGHT)
    .flex_none()
    .items_center()
    .rounded(CARD_RADIUS)
    .max_w(HOST_MAX_W)
    .text_size(BODY)
    .font_medium()
    .text_color(ui.hostMenuOpen ? t.foreground : t.muted)
    .when(disabled, (el) => el.tab_stop(false).opacity(DISABLED_OPACITY))
    .when(!disabled, (el) =>
      el
        .track_focus(ui.hostButtonHandle)
        .cursor_pointer()
        .when(ui.hostMenuOpen, (s) => s.bg(t.hover))
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .focus((s) => s.bg(t.hover).text_color(t.foreground))
        .on_key_down((event, cx) => ui.onHostButtonKeyDown(event, cx)),
    )
    .child(svg(machineIcon(activeHost.iconMachine)).size(INLINE_ICON).flex_none())
    .child(oneLine(activeHost.label).flex_initial().min_w(0))
    .child(svg(icon("chevron-down")).size(INLINE_ICON).flex_none())

  if (disabled) return trigger

  return Popover.new("chooser-host-picker")
    .anchor("top_right")
    .open(ui.hostMenuOpen)
    .track_focus(ui.hostMenuHandle)
    .on_open_change((open, cx) => ui.onHostMenuOpenChange(open, cx))
    .trigger(trigger)
    .when(ui.hostMenuOpen, (el) => el.content(hostMenu(t, ui)))
}

const hostMenu = (t: Theme, ui: AddProjectViewUi): Element =>
  menuBox(
    t,
    v_flex()
      .id("chooser-host-menu")
      .w(HOST_MENU_WIDTH)
      .max_h(HOST_MENU_MAX_H)
      .overflow_y_scroll()
      .track_scroll(ui.hostMenuScroll),
  )
    .track_focus(ui.hostMenuHandle)
    .key_context(HOST_MENU_CONTEXT)
    .on_action(HOST_MENU_CLOSE_ACTION, (_event, cx) => ui.onHostMenuClose(cx))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_key_down((event, cx) => ui.onHostMenuKeyDown(event, cx))
    .children(
      ui.hosts.map((host) => {
        const selected = host.environmentId === ui.hostId
        const enabled = host.offline === null
        const active = enabled && ui.hostMenuMark === host.environmentId

        return menuItem(h_flex().id(`chooser-host-${host.environmentId}`))
          .w_full()
          .role("menu_item")
          .flex_none()
          .text_color(enabled ? t.foreground : t.dim)
          .when(active, (el) => el.bg(t.hover).aria_active_descendant())
          .when(selected && enabled, (el) => el.aria_selected(true))
          .when(enabled, (el) =>
            el
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_hover((on, cx) => ui.onHoverHost(on ? host.environmentId : null, cx))
              .on_click((_e, cx) => {
                cx.stop_propagation()
                ui.onSelectHost(host, cx)
              }),
          )
          .child(
            svg(machineIcon(host.iconMachine))
              .size(INLINE_ICON)
              .flex_none()
              .text_color(enabled ? t.muted : t.dim),
          )
          .child(menuLabel(host.label))
          .when(host.offline !== null, (el) =>
            el.child(div().flex_none().text_size(META).text_color(t.dim).child(host.offline!)),
          )
          .when(selected && enabled, (el) =>
            el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
          )
      }),
    )

const header = (t: Theme, ui: AddProjectViewUi): Element => {
  const picker = hostChooser(t, ui)

  return h_flex()
    .flex_none()
    .w_full()
    .px(DIALOG_PAD)
    .pt(DIALOG_PAD)
    .pb(DIALOG_HEADER_PAD_B)
    .gap(DIALOG_PAD)
    .items_center()
    .justify_between()
    .child(
      h_flex()
        .h(BUTTON_SM_HEIGHT)
        .flex_none()
        .items_center()
        .child(div().text_size(TITLE).font_semibold().text_color(t.foreground).child("Add project")),
    )
    .when(picker !== null, (el) => el.child(picker!))
}

const inputLine = (t: Theme, ui: AddProjectViewUi): Element => {
  const showBack = ui.forceUrl && ui.cloning === null

  return h_flex()
    .flex_none()
    .w_full()
    .px(DIALOG_PAD)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .when(showBack, (el) =>
      el.child(
        iconButton(t, "folder-chooser-back", "chevron-left", "Back", (cx) => ui.onLeaveUrl(cx))
          .size(INPUT_HEIGHT)
          .tooltip("Back"),
      ),
    )
    .child(
      div()
        .flex_1()
        .min_w(0)
        .when(ui.cloning !== null, (el) => el.opacity(0.5))
        .child(
          Input.new(ui.field)
            .accessibility_label("Repository, path or Git URL")
            .w_full()
            .h(INPUT_HEIGHT)
            .px(12)
            .rounded(CARD_RADIUS)
            .border(1)
            .border_color(t.input)
            .text_size(BODY)
            .text_color(t.foreground),
        ),
    )
}

const captionRow = (t: Theme, id: string, words: string): Element =>
  h_flex()
    .id(id)
    .w_full()
    .flex_none()
    .pl(noteLeft(0))
    .pr(ROW_PAD_X)
    .py(4)
    .child(div().min_w(0).truncate().text_size(META).text_color(t.muted).child(words))

const quietRow = (t: Theme, id: string, words: string, danger = false): Element =>
  div()
    .id(id)
    .w_full()
    .flex_none()
    .pl(noteLeft(0))
    .pr(ROW_PAD_X)
    .py(8)
    .whitespace_normal()
    .text_size(BODY)
    .line_height(BODY_LINE)
    .text_color(danger ? destructiveColor(t) : t.muted)
    .child(words)

const dividerRow = (t: Theme, id: string): Element =>
  div().id(id).w_full().flex_none().py(6).child(div().w_full().h(1).bg(t.border))

const trailingMark = (t: Theme, ui: AddProjectViewUi, row: ChooserRow): Element | null => {
  if (row.mark === "repository") {
    return h_flex()
      .size(TILE_SIZE)
      .flex_none()
      .items_center()
      .justify_center()
      .tooltip("Git repository")
      .child(svg(icon("git-branch")).size(INLINE_ICON).flex_none().text_color(t.muted))
  }

  if (row.mark === "project") {
    const group = ui.projectGroupAt(row.path)

    const badge = group
      ? ui.tiles.tile(group, null, t.background, undefined, TILE_SIZE)
      : appTile(chosenMark(row.name, undefined), null, null, t.background, undefined, TILE_SIZE)

    return h_flex()
      .size(TILE_SIZE)
      .flex_none()
      .items_center()
      .justify_center()
      .tooltip("Already a project")
      .child(badge)
  }

  return null
}

const chooserRow = (t: Theme, ui: AddProjectViewUi, row: ChooserRow): Element => {
  const selected = ui.mark === row.key
  const mark = trailingMark(t, ui, row)
  const help = displayPath(row.path, ui.home)

  const lead =
    row.expanded !== null
      ? h_flex()
          .size(CHEVRON_BOX)
          .flex_none()
          .items_center()
          .justify_center()
          .child(chevron(row.expanded).text_color(t.muted))
      : div().size(CHEVRON_BOX).flex_none()

  return button(`chooser-row-${row.key}`, row.name)
    .selected(selected)
    .w_full()
    .h(ROW_HEIGHT)
    .flex_none()
    .pl(ROW_PAD_X + row.depth * TREE_INDENT)
    .pr(ROW_PAD_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(selected, (el) => el.bg(hoverFill(t)))
    .hover((el) => el.bg(selected ? hoverFill(t) : t.hover))
    .tooltip(help)
    .on_click((event, cx) => ui.onPressRow(row, event.click_count >= 2, cx))
    .child(lead)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(INLINE_GAP)
        .child(oneLine(row.name).flex_initial().min_w(0).text_size(BODY).text_color(t.foreground))
        .when(row.sub !== null && row.sub !== "", (el) =>
          el.child(oneLine(row.sub!).flex_1().min_w(0).text_size(META).text_color(t.muted)),
        ),
    )
    .when(mark !== null, (el) => el.child(mark!))
}

const folderNoteRow = (t: Theme, ui: AddProjectViewUi, key: string, depth: number, note: FolderNote): Element => {
  const box = div().id(`chooser-note-${key}`).w_full().flex_none().pl(noteLeft(depth)).pr(ROW_PAD_X).py(6)

  if (note.kind === "empty") {
    return box.whitespace_normal().text_size(META).text_color(t.muted).child("No folders in it")
  }

  if (note.kind === "reading") {
    const words = ui.isLocalMac ? "Reading… macOS may be asking you whether Vibest may read it." : "Reading…"

    return box.whitespace_normal().text_size(META).text_color(t.muted).child(words)
  }

  if (note.kind === "unreadable") {
    const lead = "Vibest may not read this folder."

    if (!ui.isLocalMac) {
      return box.whitespace_normal().text_size(META).font_medium().text_color(destructiveColor(t)).child(lead)
    }

    return box.child(
      v_flex()
        .w_full()
        .gap(2)
        .child(
          div().w_full().whitespace_normal().text_size(META).font_medium().text_color(destructiveColor(t)).child(lead),
        )
        .child(
          div()
            .w_full()
            .whitespace_normal()
            .text_size(META)
            .text_color(t.muted)
            .child("Allow it in System Settings, Privacy & Security, Files and Folders."),
        ),
    )
  }

  return box.whitespace_normal().text_size(META).text_color(destructiveColor(t)).child(note.message)
}

export const buildBody = (t: Theme, ui: AddProjectViewUi): BuiltBody => {
  const children: Element[] = []
  const childIndex = new Map<string, number>()

  const push = (el: Element, key?: string): void => {
    if (key !== undefined) childIndex.set(key, children.length)
    children.push(el)
  }

  if (ui.cloning !== null) {
    const headline =
      ui.cloning.targetDir !== null
        ? `Cloning into ${displayPath(ui.cloning.targetDir, ui.home)}…`
        : (() => {
            const name = repoNameFromUrl(ui.cloning.url)

            return name !== null ? `Cloning ${name}…` : "Cloning…"
          })()

    push(
      v_flex()
        .id("chooser-cloning")
        .w_full()
        .flex_none()
        .pl(noteLeft(0))
        .pr(ROW_PAD_X)
        .py(8)
        .gap(4)
        .child(
          div().w_full().whitespace_normal().text_size(BODY).font_medium().text_color(t.foreground).child(headline),
        )
        .child(div().w_full().whitespace_normal().text_size(META).text_color(t.muted).child(ui.cloning.progress)),
    )

    return { children, childIndex }
  }

  if (ui.homeError !== null) {
    push(quietRow(t, "chooser-home-error", ui.homeError, true))

    return { children, childIndex }
  }

  if (ui.hostId === "") {
    push(quietRow(t, "chooser-disconnected", "Connect to vibest to browse folders."))

    return { children, childIndex }
  }

  const { listed } = ui
  const unsupported = ui.browseUnsupportedNote

  const showNear =
    listed.showsNear && (unsupported === null || repoNameFromUrl(ui.fieldText) === null || listed.near.length > 0)

  if (showNear) {
    if (listed.kind === "url") {
      if (repoNameFromUrl(ui.fieldText) === null) {
        push(quietRow(t, "chooser-url-help", "Paste the address of a Git repository, with https or ssh."))
      } else {
        push(captionRow(t, "chooser-url-cap", "Clone into, or choose another folder below"))

        for (const row of listed.near) push(chooserRow(t, ui, row), row.key)
      }
    } else {
      const loading = ui.suggestions === null || ui.suggestions.kind === "loading"

      const cap =
        listed.near.length > 0 || loading
          ? "Repositories next to your projects, last used first"
          : `No other repository next to your projects on ${ui.there}.`

      push(captionRow(t, "chooser-near-cap", cap))

      for (const row of listed.near) push(chooserRow(t, ui, row), row.key)
    }

    push(dividerRow(t, "chooser-near-divider"))
  }

  if (unsupported !== null) {
    push(quietRow(t, "chooser-browse-unsupported", unsupported))

    return { children, childIndex }
  }

  if (listed.kind === "find") {
    if (listed.matches.length === 0) {
      push(quietRow(t, "chooser-find-empty", `Nothing found for ${ui.fieldText.trim()}.`))
    } else {
      for (const row of listed.matches) push(chooserRow(t, ui, row), row.key)
    }

    push(dividerRow(t, "chooser-find-divider"))
    push(
      div()
        .id("chooser-find-explain")
        .w_full()
        .flex_none()
        .pl(noteLeft(0))
        .pr(ROW_PAD_X)
        .py(6)
        .whitespace_normal()
        .text_size(META)
        .text_color(t.muted)
        .child(
          "Searched: repositories next to your projects, and folders shown in the tree. Enter a path to reach any other folder.",
        ),
    )

    return { children, childIndex }
  }

  for (const line of listed.tree) {
    if (line.kind === "row") push(chooserRow(t, ui, line.row), line.row.key)
    else push(folderNoteRow(t, ui, line.key, line.depth, line.note), `note:${line.key}`)
  }

  return { children, childIndex }
}

const statusLine = (t: Theme, ui: AddProjectViewUi, action: ChooserAction | null): Element | null => {
  if (ui.cloning !== null) return null

  if (ui.cloneError !== null) {
    return v_flex()
      .flex_none()
      .w_full()
      .px(DIALOG_PAD)
      .pt(8)
      .pb(12)
      .gap(2)
      .when(action !== null && action.path !== "", (el) =>
        el.child(
          div().w_full().truncate().text_size(META).text_color(t.foreground).child(displayPath(action!.path, ui.home)),
        ),
      )
      .child(div().w_full().whitespace_normal().text_size(META).text_color(destructiveColor(t)).child(ui.cloneError))
  }

  if (action === null) {
    if (ui.say === null) return null

    return h_flex()
      .flex_none()
      .w_full()
      .px(DIALOG_PAD)
      .pt(8)
      .pb(12)
      .items_center()
      .child(div().min_w(0).truncate().text_size(META).text_color(destructiveColor(t)).child(ui.say))
  }

  const note = ui.say ?? action.note

  if (action.path === "" && note === null) return null

  const tone = action.refused || ui.say !== null ? destructiveColor(t) : t.muted

  return h_flex()
    .flex_none()
    .w_full()
    .px(DIALOG_PAD)
    .pt(8)
    .pb(12)
    .gap(12)
    .items_center()
    .when(action.path !== "", (el) =>
      el.child(
        div()
          .flex_initial()
          .min_w(0)
          .truncate()
          .text_size(META)
          .text_color(t.foreground)
          .child(displayPath(action.path, ui.home)),
      ),
    )
    .when(note !== null, (el) =>
      el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(tone).child(note!)),
    )
}

const keycapBadge = (t: Theme, keys: string, solid: boolean): Element =>
  h_flex()
    .flex_none()
    .h(18)
    .px(5)
    .rounded(RADIUS_SMALL)
    .items_center()
    .justify_center()
    .bg(solid ? "#ffffff24" : t.hover)
    .child(
      div()
        .text_size(META)
        .text_color(solid ? t.solid_foreground : t.muted)
        .child(keys),
    )

interface GoButtonConfig {
  readonly label: string
  readonly enabled: boolean
  readonly solid: boolean
  readonly cap: string | null
}

const goButtonConfig = (ui: AddProjectViewUi, kind: InputKind, action: ChooserAction | null): GoButtonConfig => {
  if (ui.cloning !== null) return { label: "Cloning…", enabled: false, solid: true, cap: null }

  if (ui.adding) return { label: "Adding…", enabled: false, solid: true, cap: null }

  if (action !== null && action.target !== null) {
    const cap = action.enterActs ? "↵" : ui.isMac ? "⌘↵" : "Ctrl↵"

    return { label: `${action.verb} ${action.name}`, enabled: true, solid: action.primary, cap }
  }

  if (action !== null) return { label: action.verb, enabled: false, solid: action.primary, cap: null }

  return { label: kind === "url" ? "Clone" : "Add", enabled: false, solid: true, cap: null }
}

const footer = (t: Theme, ui: AddProjectViewUi, kind: InputKind, action: ChooserAction | null): Element => {
  const showCloneBtn = kind !== "url" && ui.cloning === null
  const go = goButtonConfig(ui, kind, action)

  const goEl = button("folder-chooser-go", go.label)
    .disabled(!go.enabled)
    .h(BUTTON_HEIGHT)
    .px(12)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(CARD_RADIUS)
    .max_w(GO_MAX_W)
    .when(go.solid, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!go.solid, (el) => el.border(1).border_color(t.border).text_color(t.foreground))
    .when(!go.enabled, (el) => el.opacity(DISABLED_OPACITY))
    .when(go.enabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) => (go.solid ? s.opacity(0.9) : s.bg(t.hover)))
        .on_click((_e, cx) => ui.onSubmit(cx)),
    )
    .child(oneLine(go.label).flex_initial().min_w(0).text_size(BODY).font_medium())
    .when(go.cap !== null, (el) => el.child(keycapBadge(t, go.cap!, go.solid)))

  const cloneBtn = button("folder-chooser-clone-url", "Clone from a URL")
    .ml(-CONTROL_INSET_X)
    .h(BUTTON_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(CARD_RADIUS)
    .text_size(BODY)
    .font_medium()
    .text_color(t.muted)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => ui.onEnterUrl(cx))
    .child(svg(icon("link")).size(CHROME_ICON).flex_none())
    .child("Clone from a URL")

  const cancelEl = dialogButton(t, "folder-chooser-cancel", "Cancel", "Cancel", false, false, (cx) => ui.onClose(cx))

  return dialogFooter(t, {
    leading: showCloneBtn ? [cloneBtn] : [],
    trailing: [cancelEl, goEl],
  })
}

export const addProjectView = (t: Theme, ui: AddProjectViewUi, body: BuiltBody): Element => {
  const { kind, action } = ui.listed
  const status = statusLine(t, ui, action)

  return v_flex()
    .id("add-project-dialog")
    .size_full()
    .text_color(t.foreground)
    .on_key_down((event, cx) => ui.onKeyDown(event, cx))
    .child(header(t, ui))
    .child(inputLine(t, ui))
    .child(
      v_flex()
        .id("folder-chooser-list")
        .role("tree")
        .accessibility_label("Folders")
        .track_focus(ui.listHandle)
        .tab_index(0)
        .flex_1()
        .min_h(0)
        .w_full()
        .px(8)
        .pt(8)
        .overflow_y_scrollbar()
        .track_scroll(ui.scroll)
        .children(body.children),
    )
    .when(status !== null, (el) => el.child(status!))
    .child(footer(t, ui, kind, action))
}

export const SLOW_DIR_MS = 300
