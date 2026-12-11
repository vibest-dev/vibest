import { h_flex, HoverCard, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openProjectContextMenu } from "../../shared/context-menu.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { otherMachines, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, type MarkChoice } from "../../shared/project-mark.ts"
import { openProject, openProjectNewMenu, relativeTime, type Selected, statusText } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CLEAR, RADIUS, RADIUS_SMALL } from "../../shared/tokens.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import type { MachineLinkRow } from "./machine-links.ts"
import { projectCard } from "./project-card.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly selected: Selected | null
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly hints: boolean
  favicon(g: ProjectGroup): string | null
  hover(id: string): (on: boolean, cx: Context) => void
  watchCtrl(held: boolean, cx: Context): void
  addProject(): void
  connectMachine(name: string, cx: Context): void
  readonly copiedLogin: string | null
  copyLogin(command: string, cx: Context): void
}

const ROW = 32
const LINK_ROW = 44
const HEADER = 32
const BOTTOM = 16
const MARK = 20
const MARK_WIDE = 26
const CARD_W = 280
const CARD_DELAY = 500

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
      .rounded(RADIUS)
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

    if (picture !== null) return image(picture).size(MARK).flex_none().rounded(RADIUS_SMALL)

    const mark = chosenMark(g.label, choice)

    return h_flex()
      .h(MARK)
      .w(MARK_WIDE)
      .flex_none()
      .rounded(RADIUS_SMALL)
      .bg(mark.fill)
      .items_center()
      .justify_center()
      .text_size(SMALL())
      .font_bold()
      .text_color(mark.color)
      .child(mark.text)
  }

  card(g: ProjectGroup): Element {
    const t = this.t
    const card = projectCard(g, home())
    const active = relativeTime(card.lastActive, Date.now())

    return v_flex()
      .w(CARD_W)
      .p(12)
      .gap(8)
      .bg(t.popover)
      .border(1)
      .border_color(t.border)
      .rounded(RADIUS)
      .text_size(SMALL())
      .text_color(t.muted)
      .child(div().text_size(TEXT()).font_medium().text_color(t.foreground).truncate().child(g.label))
      .children(
        card.places.map((place) =>
          v_flex()
            .min_w(0)
            .child(div().text_color(t.dim).child(place.machine))
            .child(div().truncate().child(place.folder)),
        ),
      )
      .child(div().child(card.agents))
      .when(active !== "", (el) =>
        el.child(
          div()
            .text_color(t.dim)
            .child(active === "now" ? "Active now" : `Active ${active} ago`),
        ),
      )
  }

  group(g: ProjectGroup, index: number): Element {
    return HoverCard.new(`card-${g.key}`)
      .anchor("left_center")
      .open_delay(CARD_DELAY)
      .trigger(this.groupRow(g, index))
      .content(this.card(g))
  }

  groupRow(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const elsewhere = otherMachines(g)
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

    if (elsewhere.length === 0 && status === null) return row.when(hovered, (el) => el.child(plus))

    return row.child(
      h_flex()
        .relative()
        .flex_none()
        .gap(8)
        .items_center()
        .children(
          elsewhere.map((machine) =>
            svg(machineIcon(machine))
              .id(`on-${machine}-${g.key}`)
              .size(MARK)
              .flex_none()
              .text_color(t.dim)
              .tooltip(g.members.some((m) => m.machine === LOCAL) ? `Also on ${machine}` : `On ${machine}`),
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

  link(row: MachineLinkRow): Element {
    const t = this.t

    return h_flex()
      .id(`machine-link-${row.name}`)
      .h(LINK_ROW)
      .px(8)
      .gap(8)
      .items_center()
      .flex_none()
      .text_size(SMALL())
      .tooltip(
        row.login !== null
          ? `${row.name} needs a login: run ${row.login}`
          : `${row.name} · ${row.why === "" ? row.note : row.why}`,
      )
      .child(svg(machineIcon(row.name)).size(MARK).flex_none().text_color(t.dim))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .child(div().truncate().text_color(t.muted).child(row.name))
          .child(div().truncate().text_color(t.dim).child(row.note)),
      )
      .when(row.canConnect, (el) =>
        el.child(
          actionPill(t, `machine-connect-${row.name}`, "Connect", false, false, (cx) =>
            this.ui.connectMachine(row.name, cx),
          ),
        ),
      )
      .when(row.login !== null, (el) =>
        el.child(
          actionPill(
            t,
            `machine-login-copy-${row.name}`,
            this.ui.copiedLogin === row.login ? "Copied" : "Copy login",
            false,
            false,
            (cx) => this.ui.copyLogin(row.login!, cx),
          ),
        ),
      )
  }

  render(groups: readonly ProjectGroup[], links: readonly MachineLinkRow[], note: string, spaces: Element): Element {
    const t = this.t

    return v_flex()
      .id("sidebar-lists")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .overflow_y_scrollbar()
      .on_window_mouse_move((e, cx) => this.ui.watchCtrl(e.modifiers.control, cx))
      .child(
        h_flex()
          .h(HEADER)
          .pl(12)
          .pr(8)
          .flex_none()
          .items_center()
          .text_size(SMALL())
          .text_color(t.dim)
          .gap(8)
          .child(div().flex_none().child("Projects"))
          .child(div().flex_1().min_w(0).truncate().text_right().child(note))
          .child(iconButton(t, "project-new", "plus", () => this.ui.addProject())),
      )
      .child(
        v_flex()
          .id("projects")
          .flex_none()
          .px(4)
          .gap(4)
          .pb(BOTTOM)
          .when(groups.length === 0, (el) =>
            el.child(div().px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")),
          )
          .children(groups.map((g, i) => this.group(g, i)))
          .children(links.map((row) => this.link(row))),
      )
      .child(spaces)
  }
}
