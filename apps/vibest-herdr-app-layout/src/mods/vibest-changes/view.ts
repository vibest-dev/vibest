import type { ChangedFile } from "@vibest/state/changed-files"
import type { BranchOption, GroupKind } from "@vibest/state/changes"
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

import { actionPill, chevron, iconPlace } from "../../shared/card.ts"
import { fileLine, lineCounts } from "../../shared/changed-file.ts"
import { type CommentsUi, commentsView, hasComments } from "../../shared/comments-ui.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, oneLine, readable } from "../../shared/controls.ts"
import { type DiffLines, diffView } from "../../shared/diff-view.ts"
import { icon, iconButton, INLINE_ICON, inlineIconButton } from "../../shared/icon-button.ts"
import { menuLabel, menuRow, menuSeparator } from "../../shared/menu.ts"
import { untilTurned } from "../../shared/page-turn.ts"
import type { RowList } from "../../shared/row-list.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import {
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_RADIUS,
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_PAD,
  PANEL_INSET,
  RADIUS,
} from "../../shared/tokens.ts"
import { LIST_MIN_W } from "./list-room.ts"
import type { ChangeRow, DiffPage, FileRow, GroupRow } from "./rows.ts"

const HEADER_H = 36
const BRANCH_SHRINK = 1000
const NO_BASE = "No main or origin/main to compare this branch's commits against"
const FILE_ROW_H = 28
const REFUSED_MAX_H = 160
const PICKER_W = 320
const PICKER_MAX_H = 360

export interface ChangesUi {
  readonly hasProject: boolean
  readonly options: readonly BranchOption[]
  readonly shown: BranchOption | null
  readonly rows: readonly ChangeRow[]
  readonly rowList: RowList<ChangeRow>
  readonly folded: ReadonlySet<GroupKind>
  readonly noBase: boolean
  readonly open: FileRow | null
  readonly page: DiffPage | null
  readonly late: boolean
  readonly isSeen: (row: FileRow) => boolean
  readonly toggleSeen: (cx: Context) => void
  readonly lines: DiffLines
  readonly comments: CommentsUi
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
  readonly pickFile: (open: FileRow, cx: Context) => void
  readonly toggleGroup: (kind: GroupKind, cx: Context) => void
  readonly showList: (shown: boolean, cx: Context) => void
  readonly refresh: (cx: Context) => void
}

const statusColor = (t: Theme, status: ChangedFile["status"]): Color => {
  const red = destructiveColor(t)

  return { A: t.done, D: red, U: red, M: t.muted }[status]
}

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
      el.child(div().truncate().text_size(META).text_color(t.muted).child(option.name)),
    )

const picker = (t: Theme, ui: ChangesUi): Element => {
  const shown = ui.shown

  const named = (el: Element): Element =>
    el
      .h(BUTTON_SM_HEIGHT)
      .min_w(0)
      .px(BUTTON_SM_PAD_X)
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .child(svg(icon("git-branch")).size(INLINE_ICON).flex_none().text_color(t.muted))
      .child(
        oneLine(shown === null ? "Branch" : (shown.title ?? shown.name))
          .text_size(BODY)
          .font_medium(),
      )
      .when(shown?.title != null, (row) =>
        row.child(oneLine(shown!.name).flex_shrink(BRANCH_SHRINK).text_size(META).text_color(t.muted)),
      )

  if (shown !== null && shown.ref === null && ui.options.length === 1)
    return named(
      h_flex()
        .id("changes-branch")
        .accessibility_label(shown.title ?? shown.name),
    )

  const trigger = named(button("changes-branch", "Choose branch or worktree"))
    .rounded(CARD_RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => ui.setPickerOpen(!ui.pickerOpen, cx))
    .child(svg(icon("chevron-down")).size(INLINE_ICON).flex_none().text_color(t.dim))

  const hasStart = Boolean(shown?.ref)

  const list = v_flex()
    .id("changes-branches")
    .role("menu")
    .w(PICKER_W)
    .max_h(PICKER_MAX_H)
    .overflow_y_scroll()
    .p(MENU_PAD)
    .gap(2)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.popover)
    .shadow_lg()
    .children(
      ui.options.map((option) =>
        Checkbox.new(`changes-branch-${option.key}`)
          .h_flex()
          .role("menu_item_radio")
          .checked(option.key === shown?.key)
          .accessibility_label([option.title, option.name].filter(Boolean).join(", "))
          .px(CONTROL_INSET_X)
          .py(INLINE_GAP_TIGHT)
          .gap(INLINE_GAP)
          .items_center()
          .rounded(RADIUS)
          .cursor_pointer()
          .when(option.key === shown?.key, (el) => el.bg(t.border))
          .hover((s) => s.bg(t.hover))
          .on_change((_checked, cx) => ui.pickBranch(option.key, cx))
          .when(hasStart, (el) => el.child(iconPlace(div())))
          .child(branchLabel(t, option)),
      ),
    )
    .when(hasStart, (el) =>
      el.child(menuSeparator(t, "changes-start-separator")).child(
        menuRow(t, "changes-start-agent", "Start an agent on", false, true, shown!.ref!)
          .on_click((_e, cx) => ui.startAgent(shown!.ref!, cx))
          .child(iconPlace(svg(icon("terminal")).size(INLINE_ICON).flex_none().text_color(t.muted)))
          .child(menuLabel(`Start an agent on ${shown!.ref}`)),
      ),
    )

  return Popover.new("changes-branch-picker")
    .anchor("top_left")
    .open(ui.pickerOpen)
    .on_open_change((open, cx) => ui.setPickerOpen(open, cx))
    .trigger(
      h_flex()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(trigger),
    )
    .content(list)
}

const emptyNote = (ui: ChangesUi): string => {
  if (!ui.hasProject) return "Open a project to see its changes"

  if (ui.error !== null) return ui.error

  if (ui.loading || ui.shown === null) return "Loading changes…"

  if (ui.noBase) return NO_BASE

  return "No changes on this branch"
}

const listRow = (id: string, name: string): Element =>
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

const groupHeader = (t: Theme, ui: ChangesUi, { group, add, del }: GroupRow): Element => {
  const folded = ui.folded.has(group.kind)

  return lineCounts(
    t,
    listRow(`changes-group-${group.kind}`, controlName(folded ? "Expand" : "Collapse", group.title))
      .tooltip(group.title)
      .text_size(META)
      .child(iconPlace(chevron(!folded).text_color(t.muted)))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(INLINE_GAP_TIGHT)
          .items_center()
          .child(div().min_w(0).truncate().font_medium().text_color(t.muted).child(group.title))
          .child(div().flex_none().text_color(t.muted).child(String(group.files.length))),
      ),
    add,
    del,
  )
}

const fileRow = (t: Theme, { kind, file: f }: FileRow, isSeen: boolean): Element => {
  const row = listRow(`change-${kind}-${f.path}`, controlName("Show diff for", f.path))
    .tooltip(f.path)
    .child(iconPlace(div().text_size(META).font_medium().text_color(statusColor(t, f.status)).child(f.status)))

  const seen = isSeen ? svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.muted) : null

  return fileLine(t, row, f.path, f.add, f.del, seen)
}

const statusName = { A: "Added", M: "Modified", D: "Deleted", U: "Unmerged" } as const

const fileHeader = (t: Theme, ui: ChangesUi, { row, version }: DiffPage): Element => {
  const { file } = row
  const isSeen = ui.isSeen(row)

  return h_flex()
    .h(FILE_ROW_H)
    .flex_none()
    .px(16)
    .gap(INLINE_GAP)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .tooltip(file.path)
    .child(div().flex_none().text_size(META).text_color(statusColor(t, file.status)).child(statusName[file.status]))
    .child(div().flex_1().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(file.path))
    .when(version !== null, (el) =>
      el.child(
        inlineIconButton(t, "changes-seen", "circle-check", "Seen", ui.toggleSeen, { on: isSeen })
          .selected(isSeen)
          .tooltip("Seen"),
      ),
    )
}

const fileList = (t: Theme, ui: ChangesUi): Element =>
  v_flex()
    .size_full()
    .p(PANEL_INSET)
    .child(
      ui.rowList.view(t, {
        id: "changes-list",
        label: "Changed files",
        rows: ui.rows,
        height: FILE_ROW_H,
        draw: (row) => ("group" in row ? groupHeader(t, ui, row) : fileRow(t, row, ui.isSeen(row))),
        isOpen: (row) => "file" in row && ui.open?.kind === row.kind && ui.open.file.path === row.file.path,
        activate: (row, cx) => ("group" in row ? ui.toggleGroup(row.group.kind, cx) : ui.pickFile(row, cx)),
      }),
    )
    .when(ui.noBase, (el) =>
      el.child(readable("changes-no-base", NO_BASE).flex_none().p(CONTROL_INSET_X).text_size(BODY).text_color(t.muted)),
    )

const openDiff = (t: Theme, ui: ChangesUi): Element => {
  const body = v_flex().size_full().min_w(0)
  const { page } = ui

  if (page === null) {
    if (ui.open !== null && !ui.late) return body

    const hint = ui.open === null ? "Select a file to see its changes" : "Loading this diff…"

    return body.child(readable("diff-hint", hint).px(16).py(INLINE_GAP_TIGHT).text_size(BODY).text_color(t.muted))
  }

  return body
    .child(fileHeader(t, ui, page))
    .child(
      untilTurned(diffView(t, `changes-diff-${page.row.kind}-${page.row.file.path}`, page.diff, ui.lines), ui.late),
    )
}

const commitLabel = (ui: ChangesUi): string => {
  if (ui.committing) return "Committing…"

  return ui.toCommit?.staged ? `Commit ${ui.toCommit.count} staged` : `Commit all ${ui.toCommit?.count}`
}

const commitField = (t: Theme, state: TextareaState): Element =>
  h_flex()
    .flex_1()
    .min_w(0)
    .min_h(32)
    .px(12)
    .items_center()
    .rounded(CARD_RADIUS)
    .border_1()
    .border_color(t.input)
    .bg(t.background)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      Textarea.new(state)
        .accessibility_label("Commit message")
        .w_full()
        .border_0()
        .bg(CLEAR)
        .text_size(BODY)
        .text_color(t.foreground),
    )

const commitBox = (t: Theme, ui: ChangesUi): Element =>
  h_flex()
    .gap(INLINE_GAP)
    .items_center()
    .child(commitField(t, ui.message))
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
    .text_color(destructiveColor(t))
    .whitespace_normal()
    .child(`Commit failed: ${why}`)

const foot = (t: Theme, ui: ChangesUi): Element =>
  v_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .px(PANEL_INSET)
    .py(INLINE_GAP_TIGHT)
    .border_t(1)
    .border_color(t.border)
    .when(hasComments(ui.comments), (el) => el.child(commentsView(t, ui.comments)))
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
  const hasFiles = ui.rows.length > 0

  return v_flex()
    .id("changes")
    .size_full()
    .on_size_change((size, cx) => ui.resize(size.width, cx))
    .min_h(0)
    .overflow_hidden()
    .text_color(t.foreground)
    .text_size(BODY)
    .child(
      h_flex()
        .h(HEADER_H)
        .flex_none()
        .px(PANEL_INSET)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .when(ui.hasProject, (el) => el.child(picker(t, ui))),
        )
        .when(ui.hasProject, (el) =>
          el.child(
            iconButton(t, "changes-refresh", "refresh-cw", "Refresh changes", ui.refresh).tooltip("Refresh changes"),
          ),
        )
        .when(hasFiles, (el) => {
          const label = ui.listShown ? "Hide files" : "Show files"

          return el.child(
            iconButton(t, "changes-toggle-list", "panel-right", label, (cx) => ui.showList(!ui.listShown, cx), {
              on: ui.listShown,
            }).tooltip(label),
          )
        }),
    )
    .when(!hasFiles, (el) =>
      el.child(readable("changes-note", emptyNote(ui)).px(16).py(INLINE_GAP).text_color(t.muted)),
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
    .when(hasComments(ui.comments) || ui.toCommit !== null || ui.next !== null, (el) => el.child(foot(t, ui)))
}
