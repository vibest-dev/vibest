import { h_flex, Input, type InputState, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"

import { iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { awayNote, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, COLORS, type Hex, type MarkChoice } from "../../shared/project-mark.ts"
import { openProject, openProjectNewMenu, type Selected } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly selected: Selected | null
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly editing: string | null
  readonly input: InputState
  favicon(g: ProjectGroup): string | null
  edit(key: string, cx: Context): void
  colour(key: string, color: Hex | null, cx: Context): void
  hover(id: string): (on: boolean, cx: Context) => void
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

  markEditor(g: ProjectGroup): Element {
    const t = this.t
    const chosen = chosenMark(g.label, this.ui.marks[g.key]).color

    return h_flex()
      .id(`mark-editor-${g.key}`)
      .h(ROW)
      .px(8)
      .gap(8)
      .items_center()
      .flex_none()
      .child(
        div()
          .w(64)
          .h(24)
          .px(8)
          .flex()
          .items_center()
          .rounded(4)
          .border(1)
          .border_color(t.border)
          .child(Input.new(this.ui.input).h_full().text_size(SMALL()).text_color(t.foreground)),
      )
      .children(
        COLORS.map((color) =>
          div()
            .id(`mark-${g.key}-${color}`)
            .size(MARK)
            .flex_none()
            .rounded(4)
            .bg(color)
            .when(color === chosen, (el) => el.border(2).border_color(t.foreground))
            .cursor_pointer()
            .on_click((_, cx) => this.ui.colour(g.key, color, cx)),
        ),
      )
      .child(div().flex_1())
      .child(iconButton(t, `mark-reset-${g.key}`, "x", (cx) => this.ui.colour(g.key, null, cx)))
  }

  activityIndicator(activity: ProjectGroup["activity"]): Element | null {
    const t = this.t

    if (activity === "working") {
      return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
    }

    if (activity === "idle") return null

    return div()
      .size(8)
      .flex_none()
      .rounded_full()
      .bg(t[activity] ?? t.foreground)
  }

  rollup(g: ProjectGroup): Element {
    const indicator = this.activityIndicator(g.activity)

    return h_flex()
      .flex_none()
      .gap(8)
      .items_center()
      .text_size(SMALL())
      .text_color(this.t.dim)
      .when(indicator !== null, (el) => el.child(indicator!))
      .child(String(g.tops.length))
  }

  group(g: ProjectGroup): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const away = awayNote(g)

    const head = this.row(id, ROW, on, (cx) => openProject(g, cx))
      .on_mouse_down("right", (_e, cx) => ui.edit(g.key, cx))
      .child(this.mark(g))
      .child(this.title(g.label, true).font_medium())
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
      .when(hovered, (el) => el.child(iconButton(t, `new-${g.key}`, "plus", () => openProjectNewMenu(g))))
      .when(!hovered && g.tops.length > 0, (el) => el.child(this.rollup(g)))

    const editor = ui.editing === g.key ? [this.markEditor(g)] : []

    return v_flex().flex_none().child(head).children(editor)
  }

  render(groups: readonly ProjectGroup[], note: string): Element {
    const t = this.t

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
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
          .children(groups.map((g) => this.group(g))),
      )
  }
}
