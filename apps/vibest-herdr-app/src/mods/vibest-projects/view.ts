import { h_flex, Input, type InputState, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"

import { icon, iconButton } from "../../shared/icon-button.ts"
import { awayNote, mainSession, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, COLORS, type Hex, type MarkChoice } from "../../shared/project-mark.ts"
import { newTop, openProject, openTop, type Selected, statusMark } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { LOCAL, type VibestSession } from "../../shared/vibest-model.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly now: number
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
const TOP_INDENT = 16
const MARK = 16

export class ProjectsView {
  constructor(
    readonly t: Theme,
    readonly ui: ProjectsUi,
  ) {}

  row(id: string, height: number, indent: number, on: boolean, onClick: (cx: Context) => void): Element {
    const t = this.t

    return h_flex()
      .id(id)
      .h(height)
      .pl(8 + indent)
      .pr(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .flex_none()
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

  badge(machine: string): Element {
    return div()
      .flex_none()
      .px(4)
      .rounded(4)
      .bg(this.t.hover)
      .text_size(SMALL())
      .text_color(this.t.muted)
      .child(machine)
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

  topRow(g: ProjectGroup, s: VibestSession): Element {
    return this.row(`top-${s.machine}-${s.id}`, ROW, TOP_INDENT, this.ui.selected?.top === s, (cx) => openTop(g, s, cx))
      .child(this.title(s.name, false))
      .when(s.machine !== LOCAL, (el) => el.child(this.badge(s.machine)))
      .child(statusMark(this.t, s.status, s.lastActive, this.ui.now))
  }

  groupRows(g: ProjectGroup): Element[] {
    const t = this.t
    const id = `group-${g.key}`
    const listed = g.tops.length > 0
    const chosen = this.ui.selected?.group.key === g.key
    const away = awayNote(g)

    const head = this.row(id, ROW, 0, chosen && (!listed || this.ui.selected?.top === null), (cx) => openProject(g, cx))
      .on_mouse_down("right", (_e, cx) => this.ui.edit(g.key, cx))
      .child(this.mark(g))
      .child(this.title(g.label, true))
      .when(away !== null, (el) =>
        el.child(
          svg(icon("server"))
            .id(`away-${g.key}`)
            .size(MARK)
            .flex_none()
            .text_color(t.dim)
            .tooltip(away ?? ""),
        ),
      )
      .child(
        this.ui.hovered === id
          ? iconButton(t, `new-${g.key}`, "plus", () => newTop(g, true))
          : statusMark(t, g.activity, mainSession(g.tops)?.lastActive ?? null, this.ui.now),
      )

    const rows = this.ui.editing === g.key ? [head, this.markEditor(g)] : [head]

    return listed ? [...rows, ...g.tops.map((s) => this.topRow(g, s))] : rows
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
          .pb(BOTTOM)
          .overflow_y_scrollbar()
          .when(groups.length === 0, (el) =>
            el.child(div().px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")),
          )
          .children(groups.flatMap((g) => this.groupRows(g))),
      )
  }
}
