import type { MachineLinkRow } from "@vibest/state/machine-links"
import { projectCard } from "@vibest/state/project-card"
import { type ProjectGroup } from "@vibest/state/project-groups"
import { projectStatus } from "@vibest/state/project-status"
import { relativeTime, STATUS_TONE } from "@vibest/state/vibest-model"
import { h_flex, HoverCard, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openProjectContextMenu } from "../../shared/context-menu.ts"
import { controlName, projectName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import type { HubPage } from "../../shared/hub-data.ts"
import { CHROME_ICON, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import type { ProjectTiles } from "../../shared/project-tile.ts"
import { openProject, openProjectNewMenu, type Selected, showHub, statusText } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CLEAR, RADIUS } from "../../shared/tokens.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly lastHovered: string | null
  readonly selected: Selected | null
  readonly tiles: ProjectTiles
  readonly hints: boolean
  hover(id: string): (on: boolean, cx: Context) => void
  watchCtrl(held: boolean, cx: Context): void
  addProject(): void
  readonly copiedLogin: string | null
  copyLogin(command: string, cx: Context): void
  upgrade(argv: readonly string[]): void
}

const ROW = 32
const CARD_WIDTH = 280
const CARD_DELAY = 500
const LINK_ROW = 44
const HEADER = 32

export class ProjectsView {
  constructor(
    readonly t: Theme,
    readonly ui: ProjectsUi,
  ) {}

  row(id: string, name: string, height: number, on: boolean, onClick: (cx: Context) => void): Element {
    const t = this.t

    return button(id, name)
      .h(height)
      .mx(4)
      .px(8)
      .gap(8)
      .items_center()
      .rounded(RADIUS)
      .flex_none()
      .border(1)
      .border_color(on ? t.border : CLEAR)
      .when(on, (el) => el.bg(t.selected).shadow_xs())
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
      .text_size(BODY)
      .text_color(strong ? this.t.foreground : this.t.muted)
      .child(text)
  }

  mark(g: ProjectGroup, badge: Color | null, ring: Color, status?: string): Element {
    return this.ui.tiles.tile(g, badge, ring, status)
  }

  card(g: ProjectGroup): Element {
    const t = this.t
    const card = projectCard(g, home())
    const active = relativeTime(card.lastActive, Date.now())
    const when = active === "now" ? "Active now" : `Active ${active} ago`
    const tone = t[STATUS_TONE[projectStatus(g.sessions, 0)]]

    return v_flex()
      .w(CARD_WIDTH)
      .p(10)
      .gap(8)
      .rounded(RADIUS)
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_md()
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(this.mark(g, null, t.popover))
          .child(
            div().flex_1().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(g.label),
          )
          .when(card.status !== null, (el) =>
            el.child(div().flex_none().text_size(META).text_color(tone).child(card.status!)),
          ),
      )
      .children(
        card.places.map((place) =>
          h_flex()
            .gap(8)
            .items_center()
            .text_size(META)
            .child(svg(machineIcon(place.iconMachine)).size(INLINE_ICON).flex_none().text_color(t.dim))
            .child(div().flex_none().text_color(t.foreground).child(place.machine))
            .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(place.folder)),
        ),
      )
      .child(
        div()
          .pt(8)
          .border_t(1)
          .border_color(t.border)
          .text_size(META)
          .text_color(t.dim)
          .child([card.agents, ...(active === "" ? [] : [when])].join(" · ")),
      )
  }

  group(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const status = projectStatus(g.sessions, 0)
    const label = statusText(t, status)

    const project = projectName(g)

    const row = this.row(id, controlName("Project", project), ROW, on, (cx) => openProject(g, cx))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openProjectContextMenu(g)
      })
      .child(this.mark(g, null, on ? t.selected : t.chrome))
      .child(this.title(g.label, true).font_medium())

    const withCard = (trigger: Element): Element =>
      HoverCard.new(`project-card-${g.key}`)
        .anchor("left_center")
        .open_delay(CARD_DELAY)
        .close_delay(0)
        .trigger(trigger)
        .content(ui.lastHovered === id ? this.card(g) : div())

    if (ui.hints && index < 9) {
      return withCard(
        row.child(
          div()
            .flex_none()
            .text_size(META)
            .text_color(t.dim)
            .child(`⌃${index + 1}`),
        ),
      )
    }

    return withCard(
      row
        .when(hovered, (el) =>
          el.child(
            iconButton(t, `new-${g.key}`, "plus", controlName("New session in", project), () => openProjectNewMenu(g)),
          ),
        )
        .when(!hovered && label !== null, (el) => el.child(label!)),
    )
  }

  hubRow(page: HubPage, label: string, on: boolean, count: number, loud: boolean): Element {
    const t = this.t

    return this.row(`hub-${page}`, label, ROW, on, () => showHub(page))
      .child(
        svg(`mods/vibest-sidebar/${page}.svg`)
          .size(CHROME_ICON)
          .flex_none()
          .text_color(on ? t.foreground : t.muted),
      )
      .child(this.title(label, true).font_medium())
      .when(count > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(META)
            .text_color(loud ? t.foreground : t.dim)
            .when(loud, (s) => s.font_medium())
            .child(String(count)),
        ),
      )
  }

  link(row: MachineLinkRow): Element {
    const t = this.t

    return h_flex()
      .id(`machine-link-${row.environmentId}`)
      .h(LINK_ROW)
      .mx(4)
      .px(8)
      .gap(8)
      .items_center()
      .flex_none()
      .text_size(META)
      .tooltip(
        row.login !== null
          ? `${row.name} needs a login: run ${row.login}`
          : `${row.name} · ${row.why === "" ? row.note : row.why}`,
      )
      .child(svg(machineIcon(row.environmentId)).size(INLINE_ICON).flex_none().text_color(t.dim))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .child(div().truncate().text_color(t.muted).child(row.name))
          .child(div().truncate().text_color(t.dim).child(row.note)),
      )
      .when(row.login !== null, (el) =>
        el.child(
          actionPill(
            t,
            `machine-login-copy-${row.environmentId}`,
            controlName("Copy login for", row.name),
            this.ui.copiedLogin === row.login ? "Copied" : "Copy login",
            false,
            false,
            (cx) => this.ui.copyLogin(row.login!, cx),
          ),
        ),
      )
      .when(row.upgrade !== null, (el) =>
        el.child(
          iconButton(
            t,
            `machine-upgrade-${row.environmentId}`,
            "mods/vibest-sidebar/upgrade.svg",
            controlName("Upgrade vibest on", row.upgrade!.target),
            () => this.ui.upgrade(row.upgrade!.argv),
          ).tooltip(`Upgrade vibest on ${row.upgrade!.target}`),
        ),
      )
  }

  section(groups: readonly ProjectGroup[], links: readonly MachineLinkRow[], note: string) {
    const t = this.t

    const empty =
      note === ""
        ? [readable("projects-empty", "No vibest projects yet.").mx(4).px(8).pt(8).text_size(BODY).text_color(t.muted)]
        : []

    const projectRows = groups.length === 0 ? empty : groups.map((g, i) => this.group(g, i))

    return {
      header: h_flex()
        .h(HEADER)
        .pl(12)
        .pr(8)
        .flex_none()
        .items_center()
        .text_size(META)
        .text_color(t.dim)
        .gap(8)
        .child(div().flex_none().text_size(SECTION).font_semibold().text_color(t.muted).child("Projects"))
        .child(readable("project-note", note).flex_1().min_w(0).truncate().text_right().justify_end())
        .child(iconButton(t, "project-new", "plus", "Add project", () => this.ui.addProject())),
      projectRows,
      links: links.map((row) => this.link(row)),
    }
  }
}
