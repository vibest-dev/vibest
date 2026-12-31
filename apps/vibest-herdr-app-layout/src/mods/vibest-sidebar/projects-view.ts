import type { MachineLinkRow } from "@vibest/state/machine-links"
import { projectCard } from "@vibest/state/project-card"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import { projectStatus } from "@vibest/state/project-status"
import type { MemberRow, ProjectRow, SessionRow, SidebarRow, SidebarRows } from "@vibest/state/sidebar-rows"
import { relativeTime } from "@vibest/state/vibest-model"
import { h_flex, HoverCard, Input, type InputState, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill, chevron } from "../../shared/card.ts"
import { openProjectContextMenu, openTerminalRowMenu, openTopbarTabContextMenu } from "../../shared/context-menu.ts"
import {
  controlName,
  environmentName,
  otherComputer,
  projectName,
  sessionName,
  withControlNames,
} from "../../shared/control-name.ts"
import { button, readableLine, oneLine } from "../../shared/controls.ts"
import { harnessTitle, harnessVisual } from "../../shared/harness-visual.ts"
import type { HubPage } from "../../shared/hub-data.ts"
import { CHROME_ICON, icon, iconButton, INLINE_ICON, inlineIconButton } from "../../shared/icon-button.ts"
import type { ActionIcon } from "../../shared/icons.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { SIDEBAR_TILE } from "../../shared/mark-tile.ts"
import type { ProjectTiles } from "../../shared/project-tile.ts"
import { openProject, openProjectNewMenu, showHub, statusText } from "../../shared/session-ui.ts"
import {
  SIDEBAR_CARD_RADIUS,
  SIDEBAR_GAP,
  SIDEBAR_HEADER,
  SIDEBAR_INSET,
  SIDEBAR_PAD,
  SIDEBAR_RADIUS,
  SIDEBAR_ROW,
  SIDEBAR_SUB_ROW,
  sidebarGroupFill,
  sidebarHover,
  sidebarRow,
  sidebarSelectedFill,
  sidebarSelectedInk,
} from "../../shared/sidebar-row.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { agentStatusColor, hoverOnGround, isLight, type Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP, INLINE_GAP_TIGHT, RADIUS } from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import { CARD_DELAY, CARD_STAY } from "./row-card.ts"

export interface ProjectsUi {
  readonly lastHovered: string | null
  readonly tiles: ProjectTiles
  readonly hints: boolean
  hover(id: string): (on: boolean, cx: Context) => void
  hoverCard(id: string): (on: boolean, cx: Context) => void
  closeCard(cx: Context): void
  watchCtrl(held: boolean, cx: Context): void
  addProject(): void
  showPage(): void
  fold(projectKey: string, folded: boolean): void
  openRow(row: MemberRow, cx: Context): void
  startTerminal(group: ProjectGroup, cx: Context): void
  startTask(group: ProjectGroup, cx: Context): void
  readonly copiedLogin: string | null
  copyLogin(command: string, cx: Context): void
  upgrade(argv: readonly string[]): void
  readonly editingKey: string | null
  readonly renameInput: InputState | null
  cancelRename(cx: Context): void
}

const CARD_WIDTH = 304
const FOLDED_ROWS_MAX = 374
const ROW_CARD_WIDTH = 240
const PLACE_MAX = 88
const LINK_ROW = 44
const FRAME_BORDER = 1
const FRAME_LEFT = 16
const FRAME_END = 3
const FRAME_SPACE = 2

type Named<Row> = Row & { readonly controlName: string }

const rowName = (row: SidebarRow): string => {
  if (row.kind === "project") return controlName("Project", projectName(row.group))

  if (row.kind === "terminal") return controlName(row.title, undefined, row.label)

  return harnessTitle(sessionName(row, row.label), row.harness === null ? null : harnessVisual(row.harness, []))
}

const placed = (glyph: Element): Element =>
  h_flex().size(SIDEBAR_TILE).flex_none().items_center().justify_center().child(glyph)

export class ProjectsView {
  constructor(
    readonly t: Theme,
    readonly ui: ProjectsUi,
  ) {}

  button(id: string, name: string, on: boolean, onClick: (cx: Context) => void, hover = sidebarHover(this.t)): Element {
    return button(id, name)
      .h(SIDEBAR_ROW)
      .px(SIDEBAR_PAD)
      .gap(8)
      .items_center()
      .flex_none()
      .map((el) => sidebarRow(this.t, el, on, hover))
      .cursor_pointer()
      .on_click((_, cx) => {
        this.ui.closeCard(cx)
        onClick(cx)
      })
  }

  row(id: string, name: string, on: boolean, onClick: (cx: Context) => void, hover?: Color): Element {
    return this.button(id, name, on, onClick, hover).mx(SIDEBAR_INSET).on_hover(this.ui.hover(id))
  }

  title(text: string, on: boolean, strong = on): Element {
    const ink = on ? sidebarSelectedInk(this.t) : strong || isLight(this.t) ? this.t.foreground : this.t.muted

    return div().flex_1().min_w(0).truncate().text_size(BODY).text_color(ink).child(text)
  }

  mark(g: ProjectGroup, badge: Color | null, ring: Color, status?: string): Element {
    return this.ui.tiles.tile(g, badge, ring, status)
  }

  surface(width: number): Element {
    const t = this.t

    return v_flex().w(width).rounded(SIDEBAR_CARD_RADIUS).border(1).border_color(t.border).bg(t.popover).shadow_md()
  }

  withCard(id: string, trigger: Element, card: () => Element): Element {
    if (this.ui.editingKey !== null) return trigger

    return HoverCard.new(`card-${id}`)
      .anchor("left_center")
      .open_delay(CARD_DELAY)
      .close_delay(CARD_STAY)
      .trigger(trigger)
      .content(this.ui.lastHovered === id ? card().on_hover(this.ui.hoverCard(id)) : div())
  }

  renameField(): Element {
    const t = this.t

    return h_flex()
      .flex_1()
      .min_w(0)
      .h(SIDEBAR_ROW - 4)
      .px(6)
      .items_center()
      .rounded(RADIUS)
      .border_1()
      .border_color(t.input)
      .bg(t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return

        cx.stop_propagation()
        this.ui.cancelRename(cx)
      })
      .child(
        Input.new(this.ui.renameInput!)
          .accessibility_label("Name")
          .flex_1()
          .min_w(0)
          .h_full()
          .text_size(BODY)
          .text_color(t.foreground),
      )
  }

  program(row: MemberRow): string[] {
    if (row.kind === "terminal") return [row.shell.program]

    return row.harness === null ? [] : [harnessVisual(row.harness, []).label]
  }

  tile(row: MemberRow): Element {
    return toolTile(
      row.kind === "terminal" ? "icons/shell.svg" : harnessVisual(row.harness ?? "", []).icon,
      SIDEBAR_TILE,
    )
  }

  rowCard(row: MemberRow, pinnedFrom: ProjectGroup | null): Element {
    const t = this.t

    return this.surface(ROW_CARD_WIDTH)
      .px(14)
      .py(10)
      .text_size(META)
      .text_color(t.muted)
      .child(div().text_size(BODY).font_medium().text_color(t.foreground).child(row.title))
      .when(pinnedFrom !== null, (el) =>
        el.child(
          h_flex()
            .gap(8)
            .py(2)
            .items_center()
            .child(this.ui.tiles.tile(pinnedFrom!, null, t.popover, undefined, SIDEBAR_TILE))
            .child(div().flex_1().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(row.projectLabel)),
        ),
      )
      .child(div().child([...this.program(row), environmentName(row)].join(" · ")))
      .when(row.down !== null, (el) => el.child(div().child(row.down!)))
  }

  filled(el: Element, row: Named<MemberRow>, place: string | null = null): Element {
    if (row.kind === "session" && this.ui.editingKey === row.key && this.ui.renameInput !== null) {
      return el.child(this.tile(row)).child(this.renameField())
    }

    const label = statusText(this.t, row.status)

    return el
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        this.ui.closeCard(cx)

        if (row.kind === "terminal") openTerminalRowMenu(row)
        else openTopbarTabContextMenu(row, row.controlName)
      })
      .child(this.tile(row))
      .child(this.title(row.title, row.active))
      .when(place !== null, (line) =>
        line.child(
          div()
            .flex_none()
            .max_w(PLACE_MAX)
            .truncate()
            .text_size(META)
            .text_color(isLight(this.t) ? this.t.muted : this.t.dim)
            .child(place!),
        ),
      )
      .when(label !== null, (line) => line.child(label!))
      .when(row.down !== null, (line) => line.opacity(0.6))
  }

  newMenu(g: ProjectGroup) {
    return (cx: Context): void => {
      this.ui.closeCard(cx)
      openProjectNewMenu(g, undefined, "pointer", true)
    }
  }

  starts(g: ProjectGroup): Element {
    const t = this.t

    const item = (id: string, name: string, glyph: ActionIcon, word: string, onClick: (cx: Context) => void): Element =>
      actionPill(
        t,
        id,
        name,
        h_flex()
          .gap(INLINE_GAP_TIGHT)
          .items_center()
          .justify_center()
          .child(svg(icon(glyph)).size(INLINE_ICON).flex_none().text_color(t.muted))
          .child(div().child(word)),
        false,
        false,
        onClick,
      )
        .flex_1()
        .min_w(0)
        .px(6)

    return h_flex()
      .w_full()
      .px(6)
      .pb(6)
      .gap(INLINE_GAP)
      .child(item(`new-session-${g.key}`, "New agent", "plus", "Agent", this.newMenu(g)))
      .child(
        item(`new-terminal-${g.key}`, "New terminal", "terminal", "Terminal", (cx) => this.ui.startTerminal(g, cx)),
      )
      .child(
        item(`start-with-task-${g.key}`, "Start with a task", "square-pen", "Task", (cx) => this.ui.startTask(g, cx)),
      )
  }

  foldedList(g: ProjectGroup, rows: readonly MemberRow[]): Element {
    return this.surface(CARD_WIDTH)
      .rounded(SIDEBAR_RADIUS)
      .child(
        v_flex()
          .id("folded-rows")
          .flex_none()
          .p(4)
          .gap(SIDEBAR_GAP)
          .max_h(FOLDED_ROWS_MAX)
          .overflow_y_scroll()
          .children(
            withControlNames(rows, rowName).map((row) =>
              this.filled(
                this.button(
                  `folded-${row.key}`,
                  row.controlName,
                  row.active,
                  (cx) => this.ui.openRow(row, cx),
                  this.t.hover,
                ),
                row,
                otherComputer(row),
              ),
            ),
          ),
      )
      .child(this.starts(g))
  }

  card(g: ProjectGroup, agent: SessionRow | null): Element {
    const t = this.t
    const card = projectCard(g, home())
    const active = relativeTime(card.lastActive, Date.now())
    const when = active === "now" ? "Active now" : `Active ${active} ago`
    const tone = agentStatusColor(t, projectStatus(g.sessions, 0))

    return this.surface(CARD_WIDTH)
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(this.mark(g, null, t.popover))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(BODY)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(fullName(g)),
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
                .child(placed(svg(machineIcon(place.iconMachine)).size(INLINE_ICON).flex_none().text_color(t.muted)))
                .child(div().flex_none().text_size(BODY).text_color(t.foreground).child(place.machine))
                .child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(place.folder)),
            ),
          )
          .when(agent !== null, (el) =>
            el.child(
              h_flex()
                .gap(8)
                .items_center()
                .child(placed(this.tile(agent!)))
                .child(div().flex_1().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(agent!.title))
                .children(
                  this.program(agent!).map((name) => div().flex_none().text_size(META).text_color(t.muted).child(name)),
                ),
            ),
          )
          .when((agent?.down ?? null) !== null, (el) =>
            el.child(div().text_size(META).text_color(t.muted).child(agent!.down!)),
          )
          .child(
            div()
              .pt(8)
              .border_t(1)
              .border_color(t.border)
              .text_size(META)
              .text_color(t.muted)
              .child([card.agents, ...(active === "" ? [] : [when])].join(" · ")),
          ),
      )
      .child(this.starts(g))
  }

  frame(framed: boolean, row: Element): Element {
    const t = this.t

    if (!framed) return row

    return v_flex()
      .flex_none()
      .mx(SIDEBAR_INSET)
      .rounded_t(SIDEBAR_RADIUS)
      .border_t(FRAME_BORDER)
      .border_l(FRAME_BORDER)
      .border_r(FRAME_BORDER)
      .border_color(t.border)
      .bg(sidebarGroupFill(t))
      .child(row)
  }

  project(line: Named<ProjectRow>): Element {
    const t = this.t
    const ui = this.ui
    const { group: g, index, fold, framed, active: on } = line
    const id = `group-${g.key}`
    const label = statusText(t, line.status)
    const title = this.title(fullName(g), on, true)
    const down = line.loneAgent?.down ?? null

    const open = (cx: Context): void => {
      if (fold !== null) ui.fold(g.key, fold === "open")
      else if (line.loneAgent) ui.openRow(line.loneAgent, cx)
      else openProject(g, cx)
    }

    const editingSole = line.loneAgent !== null && ui.editingKey === line.loneAgent.key && ui.renameInput !== null

    const row = this.row(id, line.controlName, on, open, !isLight(t) && framed ? hoverOnGround(t) : sidebarHover(t))
      .when(down !== null, (el) => el.opacity(0.6))
      .when(framed, (el) => el.mx(-FRAME_BORDER).mt(-FRAME_BORDER))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        ui.closeCard(cx)
        openProjectContextMenu(g, line.loneAgent)
      })
      .child(this.mark(g, null, on ? sidebarSelectedFill(t) : t.chrome))

    if (editingSole) return this.frame(framed, row.child(this.renameField()))

    const titled = row.child(
      fold === null
        ? title
        : h_flex()
            .flex_1()
            .min_w(0)
            .gap(INLINE_GAP_TIGHT)
            .items_center()
            .child(title.flex_initial())
            .child(chevron(fold === "open").text_color(t.muted)),
    )

    const withCard = (trigger: Element): Element =>
      this.frame(
        framed,
        this.withCard(id, trigger, () =>
          line.folded.length > 0 ? this.foldedList(g, line.folded) : this.card(g, line.loneAgent),
        ),
      )

    if (ui.hints && index < 9) {
      return withCard(
        titled.child(
          div()
            .flex_none()
            .text_size(META)
            .text_color(t.dim)
            .child(`⌃${index + 1}`),
        ),
      )
    }

    return withCard(titled.when(label !== null, (el) => el.child(label!)))
  }

  line(row: Named<MemberRow>, pinnedFrom: ProjectGroup | null): Element {
    const id = `row-${row.key}`
    const framed = pinnedFrom === null
    const hover = !isLight(this.t) && framed ? hoverOnGround(this.t) : sidebarHover(this.t)
    const line = this.row(id, row.controlName, row.active, (cx) => this.ui.openRow(row, cx), hover)

    return this.withCard(
      id,
      this.filled(
        line.when(framed, (el) =>
          el
            .h(SIDEBAR_SUB_ROW)
            .mx(0)
            .pr(SIDEBAR_PAD - FRAME_END),
        ),
        row,
      ),
      () => this.rowCard(row, pinnedFrom),
    )
  }

  member(row: Named<MemberRow>, last: boolean): Element {
    const t = this.t

    return v_flex()
      .flex_none()
      .mx(SIDEBAR_INSET)
      .mt(-SIDEBAR_GAP)
      .pt(SIDEBAR_GAP)
      .pl(FRAME_LEFT - FRAME_BORDER)
      .pr(FRAME_END - FRAME_BORDER)
      .border_l(FRAME_BORDER)
      .border_r(FRAME_BORDER)
      .border_color(t.border)
      .bg(sidebarGroupFill(t))
      .when(last, (el) =>
        el
          .pb(FRAME_END - FRAME_BORDER)
          .mb(FRAME_SPACE)
          .border_b(FRAME_BORDER)
          .rounded_b(SIDEBAR_RADIUS),
      )
      .child(this.line(row, null))
  }

  hubRow(page: HubPage, label: string, on: boolean, count: number, loud: boolean): Element {
    const t = this.t

    return this.row(`hub-${page}`, label, on, () => showHub(page))
      .child(
        placed(
          svg(icon(page))
            .size(CHROME_ICON)
            .flex_none()
            .text_color(on ? sidebarSelectedInk(t) : t.muted),
        ),
      )
      .child(this.title(label, on, true))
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
      .mx(SIDEBAR_INSET)
      .px(SIDEBAR_PAD)
      .gap(8)
      .items_center()
      .flex_none()
      .text_size(META)
      .tooltip(
        row.login !== null
          ? `${row.name} needs a login: run ${row.login}`
          : `${row.name} · ${row.why === "" ? row.note : row.why}`,
      )
      .child(placed(svg(machineIcon(row.environmentId)).size(INLINE_ICON).flex_none().text_color(t.dim)))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .child(div().truncate().text_size(BODY).text_color(t.muted).child(row.name))
          .child(div().truncate().text_size(META).text_color(t.muted).child(row.note)),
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
          inlineIconButton(
            t,
            `machine-upgrade-${row.environmentId}`,
            "upgrade",
            controlName("Upgrade vibest on", row.upgrade!.target),
            () => this.ui.upgrade(row.upgrade!.argv),
          ).tooltip(`Upgrade vibest on ${row.upgrade!.target}`),
        ),
      )
  }

  heading(text: string): Element {
    return h_flex()
      .h(SIDEBAR_HEADER)
      .mx(SIDEBAR_INSET)
      .pl(SIDEBAR_PAD)
      .pr(5)
      .flex_none()
      .items_center()
      .text_size(META)
      .text_color(this.t.muted)
      .gap(8)
      .child(div().flex_none().text_size(META).font_medium().text_color(this.t.muted).child(text))
  }

  addRow(): Element {
    return this.row("project-add", "Add project", false, () => this.ui.addProject())
      .child(placed(svg(icon("plus")).size(CHROME_ICON).flex_none().text_color(this.t.muted)))
      .child(div().text_size(BODY).text_color(this.t.muted).child("Add project"))
  }

  note(note: string, leadsToPage: boolean): Element {
    const words = leadsToPage
      ? button("project-note", note)
          .cursor_pointer()
          .hover((s) => s.text_color(this.t.foreground))
          .on_click(() => this.ui.showPage())
          .child(oneLine(note))
      : readableLine("project-note", note)

    return words.flex_1().min_w(0).text_right().justify_end()
  }

  list(
    { pinned, projects }: SidebarRows,
    links: readonly MachineLinkRow[],
    note: string,
    connected: boolean,
    noteLeadsToPage: boolean,
  ) {
    const named = withControlNames([...pinned, ...projects], rowName)
    const groups = new Map(projects.flatMap((row) => (row.kind === "project" ? [[row.group.key, row.group]] : [])))

    const rows = named.map((row, at) => {
      if (row.kind === "project") return this.project(row)

      if (at < pinned.length) return this.line(row, groups.get(row.projectKey) ?? null)

      return this.member(row, (named[at + 1]?.kind ?? "project") === "project")
    })

    const empty = rows.length === 0 && connected ? [this.addRow()] : []

    return {
      pinned: pinned.length === 0 ? [] : [this.heading("Pinned"), ...rows.slice(0, pinned.length)],
      projects: [
        this.heading("Projects")
          .child(this.note(note, noteLeadsToPage))
          .child(iconButton(this.t, "project-new", "plus", "Add project", () => this.ui.addProject())),
        ...empty,
        ...rows.slice(pinned.length),
        ...links.map((row) => this.link(row)),
      ],
    }
  }
}
