import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, image, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { openProjectContextMenu } from "../../shared/context-menu.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { otherEnvironments, type ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, type MarkChoice } from "../../shared/project-mark.ts"
import { openProject, openProjectNewMenu, relativeTime, type Selected, statusText } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CLEAR, RADIUS, RADIUS_SMALL } from "../../shared/tokens.ts"
import { MODS_OUTDATED, UPDATE_MODS_PROMPT } from "../../shared/vibest-model.ts"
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
  readonly copiedText: string | null
  copyText(command: string, cx: Context): void
}

const ROW = 32
const LINK_ROW = 44
const HEADER = 32
const MARK = 20
const MARK_WIDE = 26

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

  group(g: ProjectGroup, index: number): Element {
    const t = this.t
    const ui = this.ui
    const id = `group-${g.key}`
    const on = ui.selected?.group.key === g.key
    const hovered = ui.hovered === id
    const elsewhere = otherEnvironments(g)
    const status = g.tops.length > 0 ? statusText(t, g.activity) : null

    const row = this.row(id, ROW, on, (cx) => openProject(g, cx))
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
          elsewhere.map((member) =>
            svg(machineIcon(member.machine ?? member.environmentId))
              .id(`on-${member.environmentId}-${g.key}`)
              .size(MARK)
              .flex_none()
              .text_color(t.dim)
              .tooltip(g.members.some((m) => m.label === null) ? `Also on ${member.label}` : `On ${member.label}`),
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
      .id(`machine-link-${row.environmentId ?? row.name}`)
      .h(LINK_ROW)
      .mx(4)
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
      .child(
        svg(machineIcon(row.environmentId ?? row.name))
          .size(MARK)
          .flex_none()
          .text_color(t.dim),
      )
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
            `machine-login-copy-${row.environmentId}`,
            this.ui.copiedText === row.login ? "Copied" : "Copy login",
            false,
            false,
            (cx) => this.ui.copyText(row.login!, cx),
          ),
        ),
      )
  }

  updateMods(): Element {
    const t = this.t

    return h_flex()
      .mx(4)
      .px(8)
      .py(6)
      .gap(8)
      .items_center()
      .flex_none()
      .text_size(SMALL())
      .child(
        div()
          .flex_1()
          .min_w(0)
          .text_color(t.muted)
          .child("Paste this prompt to your coding agent, or follow it by hand."),
      )
      .child(
        actionPill(
          t,
          "update-mods-prompt-copy",
          this.ui.copiedText === UPDATE_MODS_PROMPT ? "Copied" : "Copy prompt",
          false,
          false,
          (cx) => this.ui.copyText(UPDATE_MODS_PROMPT, cx),
        ),
      )
  }

  section(groups: readonly ProjectGroup[], links: readonly MachineLinkRow[], note: string) {
    const t = this.t

    const listed =
      groups.length === 0
        ? [div().mx(4).px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")]
        : groups.map((g, i) => this.group(g, i))

    const projectRows = note === MODS_OUTDATED ? [this.updateMods(), ...listed] : listed

    return {
      header: h_flex()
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
      projectRows,
      links: links.map((row) => this.link(row)),
    }
  }
}
