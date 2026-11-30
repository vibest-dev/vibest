import { h_flex, Input, type InputState, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"

import { icon, iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { awayNote, type ProjectGroup } from "../../shared/project-groups.ts"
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
  folded(key: string): boolean
  fold(key: string, cx: Context): void
  allShown(key: string): boolean
  showAll(key: string, cx: Context): void
  edit(key: string, cx: Context): void
  colour(key: string, color: Hex | null, cx: Context): void
  hover(id: string): (on: boolean, cx: Context) => void
}

const ROW = 32
const HEADER = 32
const BOTTOM = 16
const TOP_INDENT = 0
const GUIDE = 16
const CLEAR = "#00000000"
const PREVIEW = 6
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
    const on = this.ui.selected?.top === s

    return this.row(`top-${s.machine}-${s.id}`, ROW, TOP_INDENT, on, (cx) => openTop(g, s, cx))
      .child(this.title(s.name, on).when(on, (el) => el.font_medium()))
      .when(s.machine !== LOCAL, (el) => el.child(this.badge(s.machine)))
      .child(statusMark(this.t, s.status, s.lastActive, this.ui.now))
  }

  rollup(g: ProjectGroup, hidden: number): Element {
    const t = this.t

    return h_flex()
      .flex_none()
      .gap(8)
      .items_center()
      .text_size(SMALL())
      .text_color(t.dim)
      .when(g.activity !== "idle", (el) =>
        el.child(
          div()
            .size(8)
            .flex_none()
            .rounded_full()
            .bg(t[g.activity] ?? t.foreground),
        ),
      )
      .child(String(hidden))
  }

  group(g: ProjectGroup): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const chosen = ui.selected?.group.key === g.key ? ui.selected : null
    const folded = ui.folded(g.key)
    const all = ui.allShown(g.key)
    const shown = g.tops.filter((s, i) => s === chosen?.top || (!folded && (all || i < PREVIEW)))
    const hidden = g.tops.length - shown.length
    const hovered = ui.hovered === id
    const away = awayNote(g)
    const some = g.tops.length > 0

    const head = this.row(id, ROW, 0, chosen?.top === null, (cx) => openProject(g, cx))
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
      .when(hovered, (el) => el.child(iconButton(t, `new-${g.key}`, "plus", () => newTop(g, true))))
      .when(!hovered && folded && some, (el) => el.child(this.rollup(g, hidden)))
      .when(some, (el) =>
        el.child(
          div()
            .id(`fold-${g.key}`)
            .size(20)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded(4)
            .text_color(t.dim)
            .hover((s) => s.bg(t.border).text_color(t.foreground))
            .cursor_pointer()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation()
              ui.fold(g.key, cx)
            })
            .child(svg(icon(folded ? "chevron-right" : "chevron-down")).size(MARK)),
        ),
      )

    const editor = ui.editing === g.key ? [this.markEditor(g)] : []

    const more =
      !folded && g.tops.length > PREVIEW
        ? [
            this.row(`more-${g.key}`, ROW, TOP_INDENT, false, (cx) => ui.showAll(g.key, cx)).child(
              this.title(all ? "Show less" : `Show ${hidden} more`, false),
            ),
          ]
        : []

    const under = [...shown.map((s) => this.topRow(g, s)), ...more]

    return v_flex()
      .flex_none()
      .child(head)
      .children(editor)
      .when(under.length > 0, (el) =>
        el.child(v_flex().ml(GUIDE).pl(8).border_l(1).border_color(t.border).children(under)),
      )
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
