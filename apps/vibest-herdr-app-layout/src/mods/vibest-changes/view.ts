import { Checkbox, h_flex, Popover, type ScrollHandle, Scrollbar, v_flex, v_virtual_list } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import type { ChangedFile } from "../../shared/changed-files.ts"
import { button, readable } from "../../shared/controls.ts"
import { HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { BODY, META, terminalFont, terminalFontSize } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, PANEL_INSET, RADIUS } from "../../shared/tokens.ts"
import type { BranchOption, DiffRow, FileGroup, Selection } from "./changes-data.ts"

const HEADER_H = 36
const NO_BASE = "No main or origin/main to compare this branch's commits against"
const FILE_ROW_H = 26
const PICKER_W = 320
const PICKER_MAX_H = 360
const HERDR_TERMINAL_FONT = "JetBrains Mono"

export interface ChangesUi {
  readonly hasProject: boolean
  readonly options: readonly BranchOption[]
  readonly shown: BranchOption | null
  readonly groups: readonly FileGroup[]
  readonly noBase: boolean
  readonly open: Selection | null
  readonly rows: readonly DiffRow[]
  readonly longest: number
  readonly gutterChars: number
  readonly diffX: ScrollHandle
  readonly loading: boolean
  readonly error: string | null
  readonly pickerOpen: boolean
  readonly setPickerOpen: (open: boolean, cx: Context) => void
  readonly pickBranch: (key: string, cx: Context) => void
  readonly pickFile: (open: Selection, cx: Context) => void
  readonly refresh: (cx: Context) => void
}

const rowHeight = (size: number): number => Math.ceil(size * 1.8)

const charWidth = (size: number): number => size * 0.64

const statusColor = (t: Theme, status: ChangedFile["status"]): Color =>
  ({ A: t.ansi2, D: t.ansi1, U: t.ansi1, M: t.blocked })[status]

const branchLabel = (t: Theme, option: BranchOption): Element =>
  v_flex()
    .min_w(0)
    .child(
      div()
        .truncate()
        .text_size(BODY)
        .text_color(t.foreground)
        .child(option.title ?? option.name),
    )
    .when(option.title !== null, (el) =>
      el.child(div().truncate().text_size(META).text_color(t.dim).child(option.name)),
    )

const picker = (t: Theme, ui: ChangesUi): Element => {
  const shown = ui.shown

  const trigger = button("changes-branch", "Choose branch or worktree")
    .h(HIT_BOX)
    .min_w(0)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => ui.setPickerOpen(!ui.pickerOpen, cx))
    .child(svg(icon("git-branch")).size(INLINE_ICON).flex_none().text_color(t.muted))
    .child(
      div()
        .min_w(0)
        .truncate()
        .text_size(BODY)
        .font_medium()
        .child(shown === null ? "Branch" : (shown.title ?? shown.name)),
    )
    .when(shown?.title != null, (el) =>
      el.child(div().min_w(0).truncate().text_size(META).text_color(t.dim).child(shown!.name)),
    )
    .child(svg(icon("chevron-down")).size(INLINE_ICON).flex_none().text_color(t.dim))

  const list = v_flex()
    .id("changes-branches")
    .role("menu")
    .w(PICKER_W)
    .max_h(PICKER_MAX_H)
    .overflow_y_scroll()
    .p(INLINE_GAP_TIGHT)
    .gap(2)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.popover)
    .shadow_lg()
    .children(
      ui.options.map((option) =>
        Checkbox.new(`changes-branch-${option.key}`)
          .role("menu_item_radio")
          .checked(option.key === shown?.key)
          .accessibility_label([option.title, option.name].filter(Boolean).join(", "))
          .px(CONTROL_INSET_X)
          .py(INLINE_GAP_TIGHT)
          .rounded(RADIUS)
          .cursor_pointer()
          .when(option.key === shown?.key, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_change((_checked, cx) => ui.pickBranch(option.key, cx))
          .child(branchLabel(t, option)),
      ),
    )

  return Popover.new("changes-branch-picker")
    .anchor("top_left")
    .open(ui.pickerOpen)
    .on_open_change((open, cx) => ui.setPickerOpen(open, cx))
    .trigger(trigger)
    .content(list)
}

const emptyNote = (ui: ChangesUi): string => {
  if (!ui.hasProject) return "Open a project to see its changes"

  if (ui.error !== null) return ui.error

  if (ui.loading || ui.shown === null) return "Loading changes…"

  if (ui.noBase) return NO_BASE

  return "No changes on this branch"
}

const lineCounts = (t: Theme, el: Element, add: number, del: number): Element =>
  el
    .when(add > 0, (row) => row.child(div().flex_none().text_size(META).text_color(t.ansi2).child(`+${add}`)))
    .when(del > 0, (row) => row.child(div().flex_none().text_size(META).text_color(t.ansi1).child(`−${del}`)))

const groupHeader = (t: Theme, group: FileGroup): Element =>
  lineCounts(
    t,
    h_flex()
      .h(FILE_ROW_H)
      .flex_none()
      .px(CONTROL_INSET_X)
      .gap(INLINE_GAP)
      .items_center()
      .text_size(META)
      .child(div().min_w(0).truncate().font_medium().text_color(t.muted).child(group.title))
      .child(div().flex_none().text_color(t.dim).child(String(group.files.length)))
      .child(div().flex_1()),
    group.files.reduce((n, f) => n + f.add, 0),
    group.files.reduce((n, f) => n + f.del, 0),
  )

const fileRow = (t: Theme, ui: ChangesUi, group: FileGroup, f: ChangedFile): Element => {
  const parts = f.path.split("/")
  const name = parts.pop() ?? f.path
  const open = ui.open?.group === group.kind && ui.open.path === f.path

  const row = button(`change-${group.kind}-${f.path}`, "Show diff for", f.path)
    .h(FILE_ROW_H)
    .flex_none()
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .tooltip(f.path)
    .selected(open)
    .when(open, (el) => el.bg(t.border))
    .when(!open, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => ui.pickFile({ group: group.kind, path: f.path }, cx))
    .child(div().w(INLINE_ICON).flex_none().text_size(META).text_color(statusColor(t, f.status)).child(f.status))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .child(
          div()
            .min_w(0)
            .text_color(t.dim)
            .truncate()
            .child(parts.length > 0 ? `${parts.join("/")}/` : ""),
        )
        .child(div().flex_shrink_0().max_w_full().truncate().child(name)),
    )

  return lineCounts(t, row, f.add, f.del)
}

const GUTTER_GAP = 10

const lineNumber = (t: Theme, value: number | undefined, width: number): Element =>
  div()
    .w(width)
    .flex_none()
    .text_right()
    .text_color(t.dim)
    .child(value === undefined ? "" : String(value))

const tint = (t: Theme, kind: DiffRow["kind"]): Color | null => {
  const tints: Partial<Record<DiffRow["kind"], Color>> = { "+": `${t.ansi2}18`, "-": `${t.ansi1}18` }

  return tints[kind] ?? null
}

const diffRow = (t: Theme, row: DiffRow, size: number, column: number, scrolled: number): Element => {
  const height = rowHeight(size)
  const gutter = column * 2 + GUTTER_GAP * 2
  const shade = tint(t, row.kind)

  if (row.kind === "@")
    return readable("hunk", row.text)
      .w_full()
      .pl(gutter)
      .h(height)
      .flex_none()
      .truncate()
      .bg(t.raised)
      .text_color(t.dim)

  return div()
    .relative()
    .w_full()
    .h(height)
    .flex_none()
    .when(shade !== null, (el) => el.bg(shade!))
    .child(readable("line", row.text, `${row.kind} ${row.text}`).size_full().pl(gutter).truncate())
    .child(
      div()
        .absolute()
        .top(0)
        .left(scrolled)
        .h_full()
        .bg(t.background)
        .child(
          h_flex()
            .h_full()
            .gap(GUTTER_GAP)
            .pr(GUTTER_GAP)
            .when(shade !== null, (el) => el.bg(shade!))
            .child(lineNumber(t, row.before, column))
            .child(lineNumber(t, row.after, column)),
        ),
    )
}

const statusName = { A: "Added", M: "Modified", D: "Deleted", U: "Unmerged" } as const

const fileHeader = (t: Theme, file: ChangedFile): Element =>
  h_flex()
    .h(FILE_ROW_H)
    .flex_none()
    .px(PANEL_INSET + CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .text_size(META)
    .tooltip(file.path)
    .child(div().flex_none().text_color(statusColor(t, file.status)).child(statusName[file.status]))
    .child(div().min_w(0).truncate().font_medium().text_color(t.foreground).child(file.path))

export const changesView = (t: Theme, ui: ChangesUi): Element => {
  const size = terminalFontSize()
  const column = Math.ceil(ui.gutterChars * charWidth(size)) + 2
  const gutter = column * 2 + GUTTER_GAP * 2
  const openFile = ui.groups.find((g) => g.kind === ui.open?.group)?.files.find((f) => f.path === ui.open?.path) ?? null
  const rows = ui.groups.reduce((n, g) => n + 1 + g.files.length, 0)

  const baseNote = ui.noBase
    ? [
        readable("changes-no-base", NO_BASE)
          .h(FILE_ROW_H)
          .flex_none()
          .px(CONTROL_INSET_X)
          .items_center()
          .text_size(META)
          .text_color(t.dim),
      ]
    : []

  const font = terminalFont() || HERDR_TERMINAL_FONT

  return v_flex()
    .id("changes")
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(BODY)
    .child(
      h_flex()
        .h(HEADER_H)
        .flex_none()
        .px(PANEL_INSET)
        .gap(INLINE_GAP)
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .when(ui.hasProject, (el) => el.child(picker(t, ui)))
        .child(div().flex_1())
        .when(ui.hasProject, (el) =>
          el.child(
            iconButton(
              t,
              "changes-refresh",
              "mods/vibest-agents/refresh-cw.svg",
              "Refresh changes",
              ui.refresh,
            ).tooltip("Refresh changes"),
          ),
        ),
    )
    .when(rows === 0, (el) =>
      el.child(
        readable("changes-note", emptyNote(ui))
          .px(PANEL_INSET + INLINE_GAP)
          .py(10)
          .text_color(t.dim),
      ),
    )
    .when(rows > 0, (el) =>
      el
        .child(
          div()
            .flex_1()
            .min_h(44)
            .max_h((rows + baseNote.length) * FILE_ROW_H + 12)
            .relative()
            .border_b(1)
            .border_color(t.border)
            .child(
              v_flex()
                .id("changes-list")
                .absolute()
                .inset_0()
                .overflow_y_scroll()
                .p(PANEL_INSET)
                .children(
                  ui.groups.flatMap((group) => [
                    groupHeader(t, group),
                    ...group.files.map((f) => fileRow(t, ui, group, f)),
                  ]),
                )
                .children(baseNote),
            )
            .child(Scrollbar.vertical("changes-list").absolute().inset_0()),
        )
        .when(openFile !== null, (row) => row.child(fileHeader(t, openFile!)))
        .child(
          div()
            .flex_1()
            .min_h(0)
            .relative()
            .font_family(font)
            .text_size(size)
            .child(
              div()
                .id("changes-diff-x")
                .size_full()
                .overflow_x_scrollbar()
                .track_scroll(ui.diffX)
                .child(
                  div()
                    .w_full()
                    .min_w(Math.max(300, ui.longest * charWidth(size) + gutter + 20))
                    .h_full()
                    .child(
                      v_virtual_list(
                        "changes-diff",
                        ui.rows.length,
                        rowHeight(size),
                        (i) => String(i),
                        (range) => {
                          const scrolled = ui.diffX.offset().x

                          return ui.rows
                            .slice(range.start, range.end)
                            .map((row) => diffRow(t, row, size, column, scrolled))
                        },
                      ).size_full(),
                    ),
                ),
            )
            .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0()),
        ),
    )
}
