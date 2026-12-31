import { harnessView } from "@vibest/state/harness-list"
import { hasRepositories, memberAt } from "@vibest/state/project-groups"
import { nextMenuHover } from "@vibest/state/start"
import { Checkbox, h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { checking, closeOverlay, knownAgents, openOverlay, panes, props, run, setShared, shared, spaces } from "herdr"

import { executeContextAction } from "../../shared/context-menu.ts"
import { environmentName } from "../../shared/control-name.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { harnessRowIcon, icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { markPath } from "../../shared/icons.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { replacedMenu } from "../../shared/menu-overlay.ts"
import { menuHeading, menuHint, menuLabel, menuRow, menuSeparator, menuSurface } from "../../shared/menu.ts"
import { noAgentTitle } from "../../shared/no-agent-notice.ts"
import { NO_AGENT_REMOTE } from "../../shared/no-agent.ts"
import { showTabs, type StartPlace } from "../../shared/session-ui.ts"
import { BODY } from "../../shared/text-size.ts"
import { destructiveColor, type Theme, themeColors } from "../../shared/theme-colors.ts"
import { CLEAR, CONTROL_INSET_X, RADIUS, INLINE_GAP_TIGHT } from "../../shared/tokens.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { CACHE } from "../../shared/view-state-slots.ts"
import { type KnownAgent, menuHarnessRows, menuHeight, spaceAgentRows, spaceMenuHeight } from "./menu-data.ts"

const AGENT_CACHE = CACHE.newMenuAgents
const MENU_ICON_SLOT = 20

const menuIconSlot = (glyph: Element): Element =>
  h_flex().w(MENU_ICON_SLOT).flex_none().items_center().justify_center().child(glyph)

interface NewMenuProps {
  readonly mode?: "project" | "space"
  readonly overlay?: string
  readonly menu?: string
  readonly projectKey?: string
  readonly label?: string
  readonly places?: readonly StartPlace[]
  readonly environmentId?: string
  readonly agentsOnly?: boolean
}

interface MenuAction {
  readonly id: string
  readonly trigger: () => void
}

const readAgentCache = (): Record<string, readonly KnownAgent[]> => {
  const raw = shared(AGENT_CACHE)

  if (!raw) return {}

  try {
    const parsed: Record<string, readonly KnownAgent[]> = JSON.parse(String(raw))

    return parsed ?? {}
  } catch {
    return {}
  }
}

const writeAgentCache = (key: string, list: readonly KnownAgent[]): void => {
  const next = { ...readAgentCache(), [key]: list }

  setShared(AGENT_CACHE, JSON.stringify(next))
}

export default class VibestNewMenu extends View {
  handle: FocusHandle
  environmentId: string | null
  hovered: string | null
  feed: SharedVibestState
  known: readonly KnownAgent[]
  loading: boolean
  error: string
  loadedKey: string | null
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    const menuProps = this.menuProps()
    const spaceMode = this.isSpaceMode()
    const activeSpace = spaceMode ? spaces().find((s) => s.active) : undefined

    this.handle = cx.focus_handle()
    this.environmentId = menuProps.environmentId ?? menuProps.places?.[0]?.environmentId ?? null
    this.hovered = null
    this.feed = new SharedVibestState()
    this.known = []
    this.loading = false
    this.error = ""
    this.loadedKey = null
    this.cx = cx

    if (checking()) return

    this.handle.focus()

    this.load(spaceMode ? (activeSpace?.machine ?? null) : this.activePlace()?.machine)
  }

  menuProps(): NewMenuProps {
    const raw: NewMenuProps | null | undefined = props()

    return raw ?? {}
  }

  isSpaceMode(): boolean {
    const menuProps = this.menuProps()

    return menuProps.mode === "space" || !menuProps.projectKey
  }

  activePlace(): StartPlace | null {
    const places = this.menuProps().places ?? []

    return places.find((p) => p.environmentId === this.environmentId) ?? null
  }

  load(machine: string | null | undefined): void {
    const key = this.environmentId ?? `space:${machine ?? ""}`
    this.loadedKey = key
    this.known = readAgentCache()[key] ?? []

    if (machine === undefined) return
    this.loading = this.known.length === 0
    this.error = ""

    this.cx.spawn(async (task) => {
      try {
        const agents = await knownAgents({ on: machine })

        if (this.loadedKey !== key) return

        this.known = agents
        this.loading = false
        this.error = ""
        writeAgentCache(key, agents)
      } catch {
        if (this.loadedKey !== key) return

        this.loading = false
        this.error = "Could not check installed agents"
      }

      task.notify()
    })
  }

  close(): void {
    const overlay = this.menuProps().overlay

    if (overlay) closeOverlay(overlay)
  }

  startAgent(harness: string): void {
    const menuProps = this.menuProps()
    const place = this.activePlace()

    if (menuProps.projectKey && place) {
      executeContextAction({ kind: "start-agent", projectKey: menuProps.projectKey, place, harness })
    }

    this.close()
  }

  startTerminal(): void {
    const { projectKey } = this.menuProps()
    const place = this.activePlace()

    if (projectKey && place) executeContextAction({ kind: "start-terminal", projectKey, place })

    this.close()
  }

  startWithTask(): void {
    const { projectKey } = this.menuProps()

    if (projectKey) executeContextAction({ kind: "start-task", projectKey, environmentId: this.environmentId })

    this.close()
  }

  closeToSpace(): void {
    this.close()
    showTabs()
  }

  startSpaceTerminal(spaceId: string | undefined): void {
    this.closeToSpace()
    run("tab.new", { space: spaceId })
  }

  startSpaceAgent(spaceId: string | undefined, name: string, argv: readonly string[]): void {
    this.closeToSpace()
    run("tab.new", { name, space: spaceId, argv: [...argv] })
  }

  startNewSpace(): void {
    this.closeToSpace()
    run("space.new")
  }

  openWorktreeDialog(action: "new" | "open", spaceId: string | undefined): void {
    const folder = panes().find((p) => p.focused)?.cwd

    this.closeToSpace()
    openOverlay({
      mod: "worktree",
      kind: "dialog",
      width: action === "new" ? 460 : 560,
      height: action === "new" ? 280 : 480,
      props: { space: spaceId, folder, action },
    })
  }

  pickPlace(place: StartPlace, cx: Context): void {
    if (this.environmentId === place.environmentId) return

    this.environmentId = place.environmentId
    this.hovered = null
    this.load(place.machine)
    cx.notify()
  }

  hover(id: string) {
    return (on: boolean, cx: Context): void => {
      if (on) {
        if (this.hovered === id) return

        this.hovered = id
        cx.notify()

        return
      }

      if (this.hovered !== id) return

      this.hovered = null
      cx.notify()
    }
  }

  handleKey(
    e: {
      readonly key: string
      readonly modifiers: { readonly control: boolean; readonly platform: boolean; readonly alt: boolean }
    },
    cx: Context,
    items: readonly MenuAction[],
    initial: MenuAction | undefined,
    onTerminal: (() => void) | null,
    shortcuts: readonly (() => void)[],
  ): void {
    if (e.key === "escape") {
      this.close()

      return
    }

    if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return

    if (e.key === "down" || e.key === "up") {
      this.hovered = nextMenuHover(
        items.map((item) => item.id),
        this.hovered,
        e.key,
      )
      cx.notify()

      return
    }

    if (e.key === "enter") {
      const selected = this.hovered ? items.find((item) => item.id === this.hovered) : initial

      selected?.trigger()

      return
    }

    if ((e.key === "t" || e.key === "T") && onTerminal !== null) {
      onTerminal()

      return
    }

    if (/^[1-9]$/.test(e.key)) {
      const trigger = shortcuts[Number(e.key) - 1]

      trigger?.()
    }
  }

  row(
    t: Theme,
    id: string,
    lead: Element,
    name: string,
    action: (cx: Context) => void,
    hint = "",
    enabled = true,
    controlName = name,
  ): Element {
    return menuRow(t, id, controlName, enabled && this.hovered === id, enabled)
      .when(enabled, (el) => el.on_hover(this.hover(id)))
      .on_click((_e, cx) => action(cx))
      .child(lead)
      .child(menuLabel(name))
      .when(hint !== "", (el) => el.child(menuHint(t, hint)))
  }

  terminalRow(t: Theme, open: () => void): Element {
    return this.row(t, "new-menu-terminal", harnessRowIcon(markPath("shell"), true), "Terminal", open, "T")
  }

  machineBar(t: Theme, places: readonly StartPlace[]): Element {
    const hoverBg = t.border

    return h_flex()
      .id("new-menu-machines")
      .h(30)
      .p(2)
      .mb(4)
      .gap(2)
      .rounded(RADIUS)
      .bg(t.chrome)
      .border(1)
      .border_color(t.border)
      .flex_none()
      .items_center()
      .children(
        places.map((place) => {
          const id = `new-menu-environment-${place.environmentId}`
          const active = place.environmentId === this.environmentId
          const hovered = !active && this.hovered === id

          return Checkbox.new(id)
            .accessibility_label(environmentName(place))
            .role("menu_item_radio")
            .checked(active)
            .h_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .px(6)
            .gap(6)
            .rounded(RADIUS)
            .items_center()
            .justify_center()
            .border(1)
            .border_color(active ? t.border : CLEAR)
            .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
            .when(!active && hovered, (el) => el.bg(hoverBg).text_color(t.foreground))
            .when(!active && !hovered, (el) => el.text_color(t.muted))
            .when(!active, (el) => el.hover((s) => s.bg(hoverBg).text_color(t.foreground)).on_hover(this.hover(id)))
            .cursor_pointer()
            .on_change((_checked, cx) => this.pickPlace(place, cx))
            .child(
              svg(machineIcon(place.machine === undefined ? place.environmentId : place.machine))
                .size(INLINE_ICON)
                .flex_none()
                .text_color(active || hovered ? t.foreground : t.dim),
            )
            .child(div().min_w(0).truncate().text_size(BODY).font_medium().child(environmentName(place)))
        }),
      )
  }

  renderSpace(t: Theme): Element {
    const space = spaces().find((s) => s.active)
    const spaceId = space?.id
    const hasSpace = Boolean(space)
    const rows = spaceAgentRows(this.known, this.error !== "")
    const installed = rows.filter((r) => r.enabled)

    const statusLine = this.error || (this.loading && rows.length === 0 ? "Checking installed agents…" : "")
    const folder = panes().find((p) => p.focused)?.cwd || space?.folder || ""
    const git = hasRepositories(memberAt(projectGroups(this.feed.state), space?.machine ?? null, folder))
    const height = spaceMenuHeight(rows.length + (statusLine ? 1 : 0), git)

    const items: MenuAction[] = [
      { id: "new-menu-terminal", trigger: () => this.startSpaceTerminal(spaceId) },
      ...installed.map((row) => ({
        id: `new-menu-agent-${row.key}`,
        trigger: () => this.startSpaceAgent(spaceId, row.label, row.argv),
      })),
      { id: "new-menu-space", trigger: () => this.startNewSpace() },
      ...(hasSpace && git
        ? [
            { id: "new-menu-worktree-new", trigger: () => this.openWorktreeDialog("new", spaceId) },
            { id: "new-menu-worktree-open", trigger: () => this.openWorktreeDialog("open", spaceId) },
          ]
        : []),
    ]

    const shortcuts = installed.map((row) => () => this.startSpaceAgent(spaceId, row.label, row.argv))

    return menuSurface(t, v_flex().id("vibest-new-menu").min_h(0).w_full().h(height))
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.handleKey(e, cx, items, items[0], () => this.startSpaceTerminal(spaceId), shortcuts))
      .child(this.terminalRow(t, () => this.startSpaceTerminal(spaceId)))
      .child(menuHeading(t, "Start an agent"))
      .child(
        v_flex()
          .id("new-menu-agents")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .children(
            rows.map((row) =>
              this.row(
                t,
                `new-menu-agent-${row.key}`,
                harnessRowIcon(row.icon, row.enabled),
                row.label,
                () => this.startSpaceAgent(spaceId, row.label, row.argv),
                row.hint,
                row.enabled,
                row.controlName,
              ),
            ),
          )
          .when(statusLine !== "", (el) =>
            el.child(
              div()
                .px(CONTROL_INSET_X)
                .py(INLINE_GAP_TIGHT)
                .text_size(BODY)
                .text_color(this.error ? destructiveColor(t) : t.muted)
                .child(statusLine),
            ),
          ),
      )
      .child(menuSeparator(t, "new-menu-separator"))
      .child(
        this.row(
          t,
          "new-menu-space",
          menuIconSlot(svg(icon("plus")).size(16).flex_none().text_color(t.foreground)),
          "New space",
          () => this.startNewSpace(),
        ),
      )
      .when(git, (el) =>
        el
          .child(
            this.row(
              t,
              "new-menu-worktree-new",
              menuIconSlot(
                svg(icon("git-branch"))
                  .size(16)
                  .flex_none()
                  .text_color(hasSpace ? t.foreground : t.dim),
              ),
              "New worktree…",
              () => this.openWorktreeDialog("new", spaceId),
              "",
              hasSpace,
            ),
          )
          .child(
            this.row(
              t,
              "new-menu-worktree-open",
              menuIconSlot(
                svg(icon("git-branch"))
                  .size(16)
                  .flex_none()
                  .text_color(hasSpace ? t.foreground : t.dim),
              ),
              "Open worktree…",
              () => this.openWorktreeDialog("open", spaceId),
              "",
              hasSpace,
            ),
          ),
      )
  }

  render(): Element {
    const t = themeColors()

    if (replacedMenu(this.menuProps().menu)) this.close()

    if (this.isSpaceMode()) return this.renderSpace(t)

    const menuProps = this.menuProps()
    const places = menuProps.places ?? []
    const hasMachinePicker = places.length > 1
    const agentsOnly = menuProps.agentsOnly === true
    const primaryEnvironmentId = menuProps.environmentId ?? places[0]?.environmentId ?? null
    const showTerminal = !agentsOnly || this.environmentId !== primaryEnvironmentId
    const showTask = !agentsOnly
    const showHeading = showTerminal || hasMachinePicker
    const place = this.activePlace()
    const heading = place?.label ? `Start an agent on ${place.label}` : "Start an agent"
    const listed = harnessView(this.feed.state, this.feed.harnesses, this.environmentId)
    const rows = menuHarnessRows(listed.harnesses, this.known)
    const usable = rows.filter((r) => r.enabled)

    const isHere = this.environmentId !== null && this.environmentId === this.feed.state.localEnvironmentId

    let statusLine = listed.failed ? "Couldn't load coding agents" : ""

    if (statusLine === "") {
      if (listed.loading) statusLine = "Checking coding agents…"
      else if (rows.length === 0) statusLine = isHere ? noAgentTitle() : NO_AGENT_REMOTE
    }

    const height = menuHeight(rows.length + (statusLine ? 1 : 0), {
      hasMachinePicker,
      showTerminal,
      showHeading,
      showTask,
    })

    const items: MenuAction[] = [
      ...(showTerminal ? [{ id: "new-menu-terminal", trigger: () => this.startTerminal() }] : []),
      ...usable.map((row) => ({
        id: `new-menu-harness-${row.harness}`,
        trigger: () => this.startAgent(row.harness),
      })),
      ...(showTask ? [{ id: "new-menu-task", trigger: () => this.startWithTask() }] : []),
    ]

    const initial = items.find((item) => item.id.startsWith("new-menu-harness-")) ?? items[0]
    const shortcuts = usable.map((row) => () => this.startAgent(row.harness))

    return menuSurface(t, v_flex().id("vibest-new-menu").min_h(0).w_full().h(height))
      .track_focus(this.handle)
      .on_key_down((e, cx) =>
        this.handleKey(e, cx, items, initial, showTerminal ? () => this.startTerminal() : null, shortcuts),
      )
      .when(hasMachinePicker, (el) =>
        el.child(this.machineBar(t, places)).child(menuSeparator(t, "new-menu-machines-separator")),
      )
      .when(showTerminal, (el) => el.child(this.terminalRow(t, () => this.startTerminal())))
      .when(showHeading, (el) => el.child(menuHeading(t, heading)))
      .child(
        v_flex()
          .id("new-menu-agents")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .children(
            rows.map((row) =>
              this.row(
                t,
                `new-menu-harness-${row.harness}`,
                harnessRowIcon(row.icon, row.enabled),
                row.label,
                () => this.startAgent(row.harness),
                row.hint,
                row.enabled,
                row.controlName,
              ),
            ),
          )
          .when(statusLine !== "", (el) =>
            el.child(
              div()
                .px(CONTROL_INSET_X)
                .py(INLINE_GAP_TIGHT)
                .text_size(BODY)
                .text_color(listed.failed ? destructiveColor(t) : t.muted)
                .child(statusLine),
            ),
          ),
      )
      .when(showTask, (el) =>
        el
          .child(menuSeparator(t, "new-menu-task-separator"))
          .child(
            this.row(
              t,
              "new-menu-task",
              menuIconSlot(svg(icon("square-pen")).size(16).flex_none().text_color(t.foreground)),
              "Start with a task…",
              () => this.startWithTask(),
            ),
          ),
      )
  }
}
