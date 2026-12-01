import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"

import type { ArchivedProjectItem } from "../../shared/archived-projects.ts"
import { openArchivedProjectContextMenu, openProjectContextMenu } from "../../shared/context-menu.ts"
import { icon, iconButton, SMALL_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { awayNote, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, type MarkChoice } from "../../shared/project-mark.ts"
import { openProject, openProjectNewMenu, type Selected, statusText } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly selected: Selected | null
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly hints: boolean
  readonly archivedOpen: boolean
  favicon(g: ProjectGroup): string | null
  hover(id: string): (on: boolean, cx: Context) => void
  watchCtrl(held: boolean, cx: Context): void
  toggleArchived(cx: Context): void
  restoreArchived(item: ArchivedProjectItem, cx: Context): void
}

const ROW = 32
const HEADER = 32
const BOTTOM = 16
const CLEAR = "#00000000"
const MARK = 16

export class ProjectsView {
  constructor(
    readonly t: Theme,
    readonly ui: ProjectsUi,
  ) {}

  row(id: string, height: number, on: boolean, onClick: (cx: Context) => void): Element {
    const t = this.t

    return h_flex()
      .id(id)
      .h(height)
      .px(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .flex_none()
      .border(1)
      .border_color(on ? t.border : CLEAR)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .cursor_pointer()
      .on_click((_, cx) => onClick(cx))
      .on_hover(this.ui.hover(id))
  }

  title(text: string, strong: boolean): Element {
    return div()
      .flex_1()
      .min_w(0)
      .truncate()
      .text_size(TEXT())
      .text_color(strong ? this.t.foreground : this.t.muted)
      .child(text)
  }

  mark(g: ProjectGroup): Element {
    const choice = this.ui.marks[g.key]
    const picture = choice ? null : this.ui.favicon(g)

    if (picture !== null) return image(picture).size(MARK).flex_none().rounded(4)

    const mark = chosenMark(g.label, choice)

    return h_flex()
      .size(MARK)
      .flex_none()
      .rounded(4)
      .bg(mark.fill)
      .items_center()
      .justify_center()
      .text_size(8)
      .font_bold()
      .text_color(mark.color)
      .child(mark.text)
  }

  group(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const away = awayNote(g)
    const status = g.tops.length > 0 ? statusText(t, g.activity) : null

    const row = this.row(id, ROW, on, (cx) => openProject(g, cx))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openProjectContextMenu(g)
      })
      .child(this.mark(g))
      .child(this.title(g.label, true).font_medium())

    if (ui.hints && index < 9) {
      return row.child(
        div()
          .flex_none()
          .text_size(SMALL())
          .text_color(t.dim)
          .child(`⌃${index + 1}`),
      )
    }

    const plus = iconButton(t, `new-${g.key}`, "plus", () => openProjectNewMenu(g), { size: MARK })

    if (away === null && status === null) return row.when(hovered, (el) => el.child(plus))

    return row.child(
      h_flex()
        .relative()
        .flex_none()
        .gap(8)
        .items_center()
        .when(away !== null, (el) =>
          el.child(
            svg(machineIcon(g.members[0]?.machine ?? null))
              .id(`away-${g.key}`)
              .size(MARK)
              .flex_none()
              .text_color(t.dim)
              .tooltip(away ?? ""),
          ),
        )
        .when(status !== null, (el) => el.child(status!))
        .when(hovered, (el) =>
          el.child(
            h_flex()
              .absolute()
              .top(0)
              .bottom(0)
              .left(0)
              .right(0)
              .justify_end()
              .items_center()
              .bg(on ? t.selected : t.hover)
              .child(plus),
          ),
        ),
    )
  }

  archivedMark(label: string): Element {
    const mark = chosenMark(label, undefined)

    return h_flex()
      .size(MARK)
      .flex_none()
      .rounded(4)
      .opacity(0.6)
      .bg(mark.fill)
      .items_center()
      .justify_center()
      .text_size(8)
      .font_bold()
      .text_color(mark.color)
      .child(mark.text)
  }

  archivedRow(item: ArchivedProjectItem): Element {
    const t = this.t
    const ui = this.ui
    const id = `archived-${item.machine}-${item.projectId || item.key}`
    const hovered = ui.hovered === id
    const isRemote = item.machine !== LOCAL

    return h_flex()
      .id(id)
      .h(ROW)
      .px(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .flex_none()
      .hover((s) => s.bg(t.hover))
      .on_hover(ui.hover(id))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openArchivedProjectContextMenu(item)
      })
      .tooltip(item.directory || item.label)
      .child(this.archivedMark(item.label))
      .child(this.title(item.label, false))
      .when(isRemote && !hovered, (el) =>
        el.child(svg(machineIcon(item.machine)).size(MARK).flex_none().text_color(t.dim).tooltip(item.machine)),
      )
      .when(hovered, (el) =>
        el.child(
          h_flex()
            .id(`restore-${id}`)
            .h(20)
            .px(6)
            .flex_none()
            .items_center()
            .rounded(5)
            .bg(t.selected)
            .border(1)
            .border_color(t.border)
            .text_size(SMALL())
            .text_color(t.foreground)
            .cursor_pointer()
            .on_click((_e, cx) => {
              cx.stop_propagation()
              ui.restoreArchived(item, cx)
            })
            .child("Restore"),
        ),
      )
  }

  archivedSection(archived: readonly ArchivedProjectItem[]): Element {
    const t = this.t
    const ui = this.ui

    return v_flex()
      .flex_none()
      .mt(8)
      .gap(2)
      .child(
        h_flex()
          .id("projects-archived-toggle")
          .h(28)
          .px(8)
          .gap(6)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .text_size(SMALL())
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.muted))
          .on_click((_e, cx) => ui.toggleArchived(cx))
          .child(
            svg(icon(ui.archivedOpen ? "chevron-down" : "chevron-right"))
              .size(SMALL_ICON)
              .flex_none(),
          )
          .child(svg(icon("archive")).size(SMALL_ICON).flex_none())
          .child(div().flex_1().min_w(0).truncate().child("Archived"))
          .child(div().flex_none().text_color(t.dim).child(String(archived.length))),
      )
      .when(ui.archivedOpen, (el) => el.children(archived.map((item) => this.archivedRow(item))))
  }

  render(groups: readonly ProjectGroup[], archived: readonly ArchivedProjectItem[], note: string): Element {
    const t = this.t

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .on_window_mouse_move((e, cx) => this.ui.watchCtrl(e.modifiers.control, cx))
      .child(
        h_flex()
          .h(HEADER)
          .px(12)
          .flex_none()
          .items_center()
          .text_size(SMALL())
          .text_color(t.dim)
          .gap(8)
          .child(div().flex_none().child("Projects"))
          .child(div().flex_1().min_w(0).truncate().text_right().child(note)),
      )
      .child(
        v_flex()
          .id("projects")
          .flex_1()
          .min_h(0)
          .px(4)
          .gap(4)
          .pb(BOTTOM)
          .overflow_y_scrollbar()
          .when(groups.length === 0 && archived.length === 0, (el) =>
            el.child(div().px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")),
          )
          .children(groups.map((g, i) => this.group(g, i)))
          .when(archived.length > 0, (el) => el.child(this.archivedSection(archived))),
      )
  }
}
