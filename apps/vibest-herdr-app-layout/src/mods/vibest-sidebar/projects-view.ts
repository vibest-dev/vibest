import { otherEnvironments, type ProjectGroup } from "@vibest/state/project-groups"
import { chosenMark, type MarkChoice } from "@vibest/state/project-mark"
import { projectStatus } from "@vibest/state/project-status"
import { relativeTime, STATUS_LABEL, STATUS_TONE } from "@vibest/state/vibest-model"
import { h_flex, HoverCard, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openProjectContextMenu } from "../../shared/context-menu.ts"
import { controlName, projectName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { lettersOn } from "../../shared/mark-style.ts"
import { appTile, markDot } from "../../shared/mark-tile.ts"
import { openProject, openProjectNewMenu, type Selected } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CLEAR, RADIUS } from "../../shared/tokens.ts"
import type { MachineLinkRow } from "./machine-links.ts"
import { projectCard } from "./project-card.ts"
import type { ModsUpdate } from "./update-mods.ts"

export interface ProjectsUi {
  readonly hovered: string | null
  readonly selected: Selected | null
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly hints: boolean
  favicon(g: ProjectGroup): string | null
  hover(id: string): (on: boolean, cx: Context) => void
  watchCtrl(held: boolean, cx: Context): void
  addProject(): void
  readonly copiedLogin: string | null
  copyLogin(command: string, cx: Context): void
  readonly modsUpdate: ModsUpdate
  updateMods(cx: Context): void
}

const MODS_BUTTON: Record<ModsUpdate["step"], string> = {
  idle: "Update mods",
  running: "Updating mods…",
  done: "Mods updated",
  failed: "Update mods",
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

  mark(g: ProjectGroup, badge: Color | null, ring: Color): Element {
    const choice = this.ui.marks[g.key]
    const mark = chosenMark(g.label, choice)

    if (!lettersOn()) return markDot(mark.color, badge, ring)

    return appTile(mark, choice ? null : this.ui.favicon(g), badge, ring)
  }

  card(g: ProjectGroup, tile: Element): Element {
    const t = this.t
    const card = projectCard(g, home())
    const active = relativeTime(card.lastActive, Date.now())
    const when = active === "now" ? "Active now" : `Active ${active} ago`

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
          .child(tile)
          .child(
            div().flex_1().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(g.label),
          ),
      )
      .children(
        g.members.map((m, i) =>
          h_flex()
            .gap(8)
            .items_center()
            .text_size(META)
            .child(svg(machineIcon(m.machine)).size(INLINE_ICON).flex_none().text_color(t.dim))
            .child(
              div()
                .flex_none()
                .text_color(t.foreground)
                .child(card.places[i]?.machine ?? ""),
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_color(t.dim)
                .child(card.places[i]?.folder ?? ""),
            ),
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
    const tone = STATUS_LABEL[status] === null ? null : t[STATUS_TONE[status]]
    const places = [...new Set(otherEnvironments(g).map((m) => m.label))]
    const running = g.sessions.length
    const detail = [...(running === 0 ? [] : [running === 1 ? "1 agent" : `${running} agents`]), ...places].join(" · ")

    const project = projectName(g)

    const row = this.row(id, controlName("Project", project), ROW, on, (cx) => openProject(g, cx))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openProjectContextMenu(g)
      })
      .child(this.mark(g, tone, on ? t.selected : t.chrome))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(6)
          .items_center()
          .child(this.title(g.label, true).flex_initial().font_medium())
          .when(detail !== "", (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.dim).child(detail)),
          ),
      )

    const tile = this.mark(g, null, t.popover)

    const withCard = (trigger: Element): Element =>
      HoverCard.new(`project-card-${g.key}`)
        .anchor("left_center")
        .open_delay(CARD_DELAY)
        .close_delay(0)
        .trigger(trigger)
        .content(this.card(g, tile))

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
      row.when(hovered, (el) =>
        el.child(
          iconButton(t, `new-${g.key}`, "plus", controlName("New session in", project), () => openProjectNewMenu(g)),
        ),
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
  }

  updateMods(): Element {
    const { step, error } = this.ui.modsUpdate

    const pill = actionPill(
      this.t,
      "update-mods",
      MODS_BUTTON.idle,
      MODS_BUTTON[step],
      true,
      step === "running" || step === "done",
      (cx) => this.ui.updateMods(cx),
    )

    return v_flex()
      .items_end()
      .gap(4)
      .child(pill)
      .when(step === "failed", (el) => el.child(div().text_size(META).text_color(this.t.blocked).child(error)))
  }

  section(groups: readonly ProjectGroup[], links: readonly MachineLinkRow[], note: string) {
    const t = this.t

    const projectRows =
      groups.length === 0
        ? [readable("projects-empty", "No vibest projects yet.").mx(4).px(8).pt(8).text_size(BODY).text_color(t.muted)]
        : groups.map((g, i) => this.group(g, i))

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
