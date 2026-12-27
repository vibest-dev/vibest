import type { ChangedFile } from "@vibest/state/changed-files"
import type { BranchOption, Diff, FileGroup, GroupKind, Selection } from "@vibest/state/changes"
import {
  Checkbox,
  h_flex,
  h_resizable,
  Popover,
  resizable_panel,
  Textarea,
  type TextareaState,
  v_flex,
} from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { actionPill, chevron } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { diffView } from "../../shared/diff-view.ts"
import { HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { menuLabel, menuRow, menuSeparator } from "../../shared/menu.ts"
import type { RowList } from "../../shared/row-list.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_Y,
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
} from "../../shared/tokens.ts"
import { LIST_MIN_W } from "./list-room.ts"
import type { ChangeRow, FileRow, GroupRow } from "./rows.ts"

const HEADER_H = 36
const NO_BASE = "No main or origin/main to compare this branch's commits against"
const FILE_ROW_H = 26
const REFUSED_MAX_H = 160
const PICKER_W = 320
const PICKER_MAX_H = 360

export interface ChangesUi {
  readonly hasProject: boolean
  readonly options: readonly BranchOption[]
  readonly shown: BranchOption | null
  readonly groups: readonly FileGroup[]
  readonly rows: readonly ChangeRow[]
  readonly rowList: RowList<ChangeRow>
  readonly folded: ReadonlySet<GroupKind>
  readonly noBase: boolean
  readonly open: Selection | null
  readonly diff: Diff
  readonly listShown: boolean
  readonly list: { readonly size: number; readonly max: number }
  readonly resize: (width: number, cx: Context) => void
  readonly toCommit: { readonly count: number; readonly staged: boolean } | null
  readonly message: TextareaState
  readonly committing: boolean
  readonly refused: string | null
  readonly commit: (cx: Context) => void
  readonly next: { readonly label: string; readonly disabled: boolean } | null
  readonly goOn: (cx: Context) => void
  readonly loading: boolean
  readonly error: string | null
  readonly pickerOpen: boolean
  readonly setPickerOpen: (open: boolean, cx: Context) => void
  readonly pickBranch: (key: string, cx: Context) => void
  readonly startAgent: (branch: string, cx: Context) => void
  readonly pickFile: (open: Selection, cx: Context) => void
  readonly toggleGroup: (kind: GroupKind, cx: Context) => void
  readonly showList: (shown: boolean, cx: Context) => void
  readonly refresh: (cx: Context) => void
}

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
    .when(!!shown?.ref, (el) =>
      el.child(menuSeparator(t, "changes-start-separator")).child(
        menuRow(t, "changes-start-agent", "Start an agent on", false, true, shown!.ref!)
          .on_click((_e, cx) => ui.startAgent(shown!.ref!, cx))
          .child(svg(icon("terminal")).size(INLINE_ICON).flex_none().text_color(t.muted))
          .child(menuLabel(`Start an agent on ${shown!.ref}`)),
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

const listRow = (t: Theme, id: string, name: string, selected: boolean, open = false): Element =>
  h_flex()
    .id(id)
    .accessibility_label(name)
    .w_full()
    .h(FILE_ROW_H)
    .flex_none()
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(open, (el) => el.bg(t.border))
    .when(selected, (el) => el.bg(t.selected))
    .when(!open && !selected, (el) => el.hover((s) => s.bg(t.hover)))

const groupHeader = (t: Theme, ui: ChangesUi, { group, add, del }: GroupRow, selected: boolean): Element => {
  const folded = ui.folded.has(group.kind)

  return lineCounts(
    t,
    listRow(t, `changes-group-${group.kind}`, controlName(folded ? "Expand" : "Collapse", group.title), selected)
      .tooltip(group.title)
      .text_size(META)
      .child(chevron(!folded).text_color(t.dim))
      .child(div().min_w(0).truncate().font_medium().text_color(t.muted).child(group.title))
      .child(div().flex_none().text_color(t.dim).child(String(group.files.length)))
      .child(div().flex_1()),
    add,
    del,
  )
}

const fileRow = (t: Theme, ui: ChangesUi, { kind, file: f }: FileRow, selected: boolean): Element => {
  const parts = f.path.split("/")
  const name = parts.pop() ?? f.path
  const open = ui.open?.group === kind && ui.open.path === f.path

  const row = listRow(t, `change-${kind}-${f.path}`, controlName("Show diff for", f.path), selected, open)
    .tooltip(f.path)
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

const fileList = (t: Theme, ui: ChangesUi): Element =>
  v_flex()
    .size_full()
    .p(PANEL_INSET)
    .child(
      ui.rowList.view({
        id: "changes-list",
        label: "Changed files",
        rows: ui.rows,
        height: FILE_ROW_H,
        draw: (row, selected) => ("group" in row ? groupHeader(t, ui, row, selected) : fileRow(t, ui, row, selected)),
        activate: (row, cx) =>
          "group" in row
            ? ui.toggleGroup(row.group.kind, cx)
            : ui.pickFile({ group: row.kind, path: row.file.path }, cx),
      }),
    )
    .when(ui.noBase, (el) =>
      el.child(readable("changes-no-base", NO_BASE).flex_none().p(CONTROL_INSET_X).text_size(META).text_color(t.dim)),
    )

const openDiff = (t: Theme, ui: ChangesUi): Element => {
  const file = ui.groups.find((g) => g.kind === ui.open?.group)?.files.find((f) => f.path === ui.open?.path)

  return v_flex()
    .size_full()
    .min_w(0)
    .when(file !== undefined, (el) => el.child(fileHeader(t, file!)))
    .child(diffView(t, `changes-diff-${ui.open?.group}-${ui.open?.path}`, ui.diff))
}

const commitLabel = (ui: ChangesUi): string => {
  if (ui.committing) return "Committing…"

  return ui.toCommit?.staged ? `Commit ${ui.toCommit.count} staged` : `Commit all ${ui.toCommit?.count}`
}

const commitBox = (t: Theme, ui: ChangesUi): Element =>
  h_flex()
    .gap(INLINE_GAP)
    .items_center()
    .child(
      div()
        .flex_1()
        .min_w(0)
        .px(CONTROL_INSET_X)
        .py(INLINE_GAP_TIGHT)
        .rounded(RADIUS)
        .border_1()
        .border_color(t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(
          Textarea.new(ui.message)
            .accessibility_label("Commit message")
            .w_full()
            .border_0()
            .bg(CLEAR)
            .text_size(BODY)
            .text_color(t.foreground),
        ),
    )
    .child(
      actionPill(
        t,
        "changes-commit",
        commitLabel(ui),
        commitLabel(ui),
        false,
        ui.committing || ui.message.value().trim() === "",
        ui.commit,
      ),
    )

const commitRefused = (t: Theme, why: string): Element =>
  div()
    .id("changes-refused")
    .max_h(REFUSED_MAX_H)
    .overflow_y_scroll()
    .px(CONTROL_INSET_X)
    .text_size(META)
    .text_color(t.ansi1)
    .whitespace_normal()
    .child(`Commit failed: ${why}`)

const foot = (t: Theme, ui: ChangesUi): Element =>
  v_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .px(PANEL_INSET)
    .py(CARD_INSET_Y)
    .border_t(1)
    .border_color(t.border)
    .when(ui.refused !== null, (el) => el.child(commitRefused(t, ui.refused!)))
    .when(ui.toCommit !== null, (el) => el.child(commitBox(t, ui)))
    .when(ui.next !== null, (el) => {
      const { label, disabled } = ui.next!

      return el.child(
        h_flex()
          .justify_end()
          .child(
            actionPill(t, "changes-next", label, div().min_w(0).truncate().child(label), true, disabled, ui.goOn)
              .flex_initial()
              .min_w(0)
              .tooltip(label),
          ),
      )
    })

export const changesView = (t: Theme, ui: ChangesUi): Element => {
  const hasFiles = ui.groups.length > 0

  return v_flex()
    .id("changes")
    .size_full()
    .on_size_change((size, cx) => ui.resize(size.width, cx))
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
        )
        .when(hasFiles, (el) => {
          const label = ui.listShown ? "Hide files" : "Show files"

          return el.child(
            iconButton(t, "changes-toggle-list", "sidebar", label, (cx) => ui.showList(!ui.listShown, cx), {
              on: ui.listShown,
            }).tooltip(label),
          )
        }),
    )
    .when(!hasFiles, (el) =>
      el.child(
        readable("changes-note", emptyNote(ui))
          .px(PANEL_INSET + INLINE_GAP)
          .py(10)
          .text_color(t.dim),
      ),
    )
    .when(hasFiles && ui.listShown, (el) =>
      el.child(
        h_resizable("changes-body")
          .flex_1()
          .min_h(0)
          .child(resizable_panel().child(openDiff(t, ui)))
          .child(resizable_panel().size(ui.list.size).size_range(LIST_MIN_W, ui.list.max).child(fileList(t, ui))),
      ),
    )
    .when(hasFiles && !ui.listShown, (el) => el.child(div().flex_1().min_h(0).size_full().child(openDiff(t, ui))))
    .when(ui.toCommit !== null || ui.next !== null, (el) => el.child(foot(t, ui)))
}
