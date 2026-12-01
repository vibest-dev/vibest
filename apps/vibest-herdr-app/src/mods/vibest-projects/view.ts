import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"

import { iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { awayNote, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, type MarkChoice } from "../../shared/project-mark.ts"
import { openProject, openProjectNewMenu, type Selected } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { workingText } from "../../shared/working-text.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly selected: Selected | null
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly hints: boolean
  favicon(g: ProjectGroup): string | null
  hover(id: string): (on: boolean, cx: Context) => void
  watchCtrl(held: boolean, cx: Context): void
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

  activityIndicator(activity: ProjectGroup["activity"]): Element | null {
    const t = this.t

    if (activity === "idle" || activity === "working") return null

    return div()
      .size(8)
      .flex_none()
      .rounded_full()
      .bg(t[activity] ?? t.foreground)
  }

  group(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const away = awayNote(g)
    const indicator = g.tops.length > 0 ? this.activityIndicator(g.activity) : null

    const row = this.row(id, ROW, on, (cx) => openProject(g, cx))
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

    return row
      .when(hovered, (el) =>
        el.child(iconButton(t, `new-${g.key}`, "plus", () => openProjectNewMenu(g), { size: MARK })),
      )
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
      .when(g.tops.length > 0 && g.activity === "working", (el) => el.child(workingText(t.working)))
      .when(indicator !== null, (el) =>
        el.child(h_flex().size(MARK).flex_none().items_center().justify_center().child(indicator!)),
      )
  }

  render(groups: readonly ProjectGroup[], note: string): Element {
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
          .when(groups.length === 0, (el) =>
            el.child(div().px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")),
          )
          .children(groups.map((g, i) => this.group(g, i))),
      )
  }
}
