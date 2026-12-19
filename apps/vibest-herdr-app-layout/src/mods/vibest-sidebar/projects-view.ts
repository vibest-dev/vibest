import { otherEnvironments, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import { chosenMark, type MarkChoice } from "@vibest/state/project-mark"
import { projectStatus } from "@vibest/state/project-status"
import { relativeTime } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openProjectContextMenu } from "../../shared/context-menu.ts"
import { controlName, projectName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { lettersOn } from "../../shared/mark-style.ts"
import { MARK, markDot, markTile } from "../../shared/mark-tile.ts"
import { openProject, openProjectNewMenu, type Selected, statusText } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CLEAR, RADIUS, RADIUS_SMALL } from "../../shared/tokens.ts"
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
      .text_size(BODY)
      .text_color(strong ? this.t.foreground : this.t.muted)
      .child(text)
  }

  mark(g: ProjectGroup): Element {
    const choice = this.ui.marks[g.key]
    const mark = chosenMark(g.label, choice)

    if (!lettersOn()) return markDot(mark)

    const picture = choice ? null : this.ui.favicon(g)

    if (picture !== null) return image(picture).size(MARK).flex_none().rounded(RADIUS_SMALL)

    return markTile(mark)
  }

  card(g: ProjectGroup): string {
    const card = projectCard(g, home())
    const active = relativeTime(card.lastActive, Date.now())

    return [
      g.label,
      ...card.places.map((place) => `${place.machine}: ${place.folder}`),
      card.agents,
      ...(active === "" ? [] : [active === "now" ? "Active now" : `Active ${active} ago`]),
    ].join("\n")
  }

  elsewhere(g: ProjectGroup, members: readonly ProjectMember[]): Element {
    const places = [...new Map(members.map((m) => [m.environmentId, m])).values()]
    const [only] = places
    const on = g.members.some((m) => m.label === null) ? "Also on" : "On"
    const picture = places.length === 1 && only ? machineIcon(only.machine ?? only.environmentId) : icon("server")

    return div()
      .id(`on-${g.key}`)
      .flex_none()
      .tooltip(`${on} ${places.map((m) => m.label).join(", ")}`)
      .child(svg(picture).size(INLINE_ICON).text_color(this.t.dim))
  }

  group(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const elsewhere = otherEnvironments(g)
    const status = statusText(t, projectStatus(g.sessions, 0))

    const project = projectName(g)

    const row = this.row(id, controlName("Project", project), ROW, on, (cx) => openProject(g, cx))
      .tooltip(this.card(g))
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
          .text_size(META)
          .text_color(t.dim)
          .child(`⌃${index + 1}`),
      )
    }

    const plus = iconButton(t, `new-${g.key}`, "plus", controlName("New session in", project), () =>
      openProjectNewMenu(g),
    )

    if (elsewhere.length === 0 && status === null) return row.when(hovered, (el) => el.child(plus))

    return row.child(
      h_flex()
        .relative()
        .flex_none()
        .gap(8)
        .items_center()
        .when(elsewhere.length > 0, (el) => el.child(this.elsewhere(g, elsewhere)))
        .when(status === null && hovered, (el) => el.child(plus))
        .when(status !== null, (el) => el.child(status!))
        .when(status !== null && hovered, (el) =>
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
