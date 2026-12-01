import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, image, svg, View } from "gpui-kit"
import { checking, closeOverlay, knownAgents, openOverlay, panes, props, run, setShared, shared, spaces } from "herdr"

import { machineIcon } from "../../shared/machine-icons.ts"
import { requestNewAgent, requestNewTerminal, type StartPlace } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { type HarnessChoice, harnesses } from "../../shared/vibest-source.ts"
import {
  type KnownAgent,
  menuHarnessRows,
  menuHeight,
  nextMenuHover,
  spaceAgentRows,
  spaceMenuHeight,
} from "./menu-data.ts"

const HARNESS_CACHE = "vibest.new-menu.harnesses"
const AGENT_CACHE = "vibest.new-menu.agents"
const ROW_H = 31
const CLEAR = "#00000000"

interface NewMenuProps {
  readonly mode?: "project" | "space"
  readonly overlay?: string
  readonly projectKey?: string
  readonly label?: string
  readonly places?: readonly StartPlace[]
  readonly machine?: string
}

interface MenuAction {
  readonly id: string
  readonly trigger: () => void
}

const shortMachineLabel = (machine: string): string => (machine === LOCAL ? "Local" : machine)

const readHarnessCache = (): Record<string, readonly HarnessChoice[]> => {
  const raw = shared(HARNESS_CACHE)

  if (!raw) return {}

  try {
    const parsed: Record<string, readonly HarnessChoice[]> = JSON.parse(String(raw))

    return parsed ?? {}
  } catch {
    return {}
  }
}

const writeHarnessCache = (machine: string, list: readonly HarnessChoice[]): void => {
  const next = { ...readHarnessCache(), [machine]: list }

  setShared(HARNESS_CACHE, JSON.stringify(next))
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

const writeAgentCache = (machine: string, list: readonly KnownAgent[]): void => {
  const next = { ...readAgentCache(), [machine]: list }

  setShared(AGENT_CACHE, JSON.stringify(next))
}

export default class VibestNewMenu extends View {
  handle: FocusHandle
  machine: string
  hovered: string | null
  choices: readonly HarnessChoice[]
  known: readonly KnownAgent[]
  loading: boolean
  error: string
  loadedMachine: string | null
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    const menuProps = this.menuProps()
    const spaceMode = this.isSpaceMode()
    const activeSpace = spaceMode ? spaces().find((s) => s.active) : undefined

    const initial = spaceMode
      ? (activeSpace?.machine ?? LOCAL)
      : (menuProps.machine ?? menuProps.places?.[0]?.machine ?? LOCAL)

    this.handle = cx.focus_handle()
    this.machine = initial
    this.hovered = null
    this.choices = []
    this.known = []
    this.loading = false
    this.error = ""
    this.loadedMachine = null
    this.cx = cx

    if (checking()) return

    this.handle.focus()

    if (spaceMode) this.loadSpace(initial)
    else this.load(initial)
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

    return places.find((p) => p.machine === this.machine) ?? places[0] ?? null
  }

  load(machine: string): void {
    this.loadedMachine = machine
    this.choices = readHarnessCache()[machine] ?? []
    this.known = readAgentCache()[machine] ?? []
    this.loading = this.choices.length === 0
    this.error = ""

    this.cx.spawn(async (task) => {
      try {
        const fetched = await harnesses(machine)

        if (this.loadedMachine !== machine) return

        this.choices = fetched
        this.loading = false
        this.error = ""
        writeHarnessCache(machine, fetched)
      } catch (err) {
        if (this.loadedMachine !== machine) return

        this.loading = false
        this.error = err instanceof Error ? err.message : String(err)
      }

      task.notify()
    })

    this.cx.spawn(async (task) => {
      try {
        const agents = await knownAgents({ on: machine === LOCAL ? null : machine })

        if (this.loadedMachine !== machine) return

        this.known = agents
        writeAgentCache(machine, agents)
        task.notify()
      } catch {
        return
      }
    })
  }

  loadSpace(machine: string): void {
    this.loadedMachine = machine
    this.known = readAgentCache()[machine] ?? []
    this.loading = this.known.length === 0
    this.error = ""

    this.cx.spawn(async (task) => {
      try {
        const agents = await knownAgents({ on: machine === LOCAL ? null : machine })

        if (this.loadedMachine !== machine) return

        this.known = agents
        this.loading = false
        this.error = ""
        writeAgentCache(machine, agents)
      } catch {
        if (this.loadedMachine !== machine) return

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

  startTerminal(): void {
    const menuProps = this.menuProps()
    const place = this.activePlace()

    this.close()

    if (menuProps.projectKey && place) requestNewTerminal(menuProps.projectKey, menuProps.label ?? "", place)
  }

  startAgent(harness: string): void {
    const menuProps = this.menuProps()
    const place = this.activePlace()

    this.close()

    if (menuProps.projectKey && place) requestNewAgent(menuProps.projectKey, place, harness)
  }

  startSpaceTerminal(spaceId: string | undefined): void {
    this.close()
    run("tab.new", { space: spaceId })
  }

  startSpaceAgent(spaceId: string | undefined, name: string, argv: readonly string[]): void {
    this.close()
    run("tab.new", { name, space: spaceId, argv: [...argv] })
  }

  startNewSpace(): void {
    this.close()
    run("space.new")
  }

  openWorktreeDialog(action: "new" | "open", spaceId: string | undefined): void {
    const folder = panes().find((p) => p.focused)?.cwd

    this.close()
    openOverlay({
      mod: "worktree",
      kind: "dialog",
      width: action === "new" ? 460 : 560,
      height: action === "new" ? 280 : 480,
      props: { space: spaceId, folder, action },
    })
  }

  pickMachine(machine: string, cx: Context): void {
    if (this.machine === machine) return

    this.machine = machine
    this.hovered = null
    this.load(machine)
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
    onTerminal: () => void,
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
      const selected = this.hovered ? items.find((item) => item.id === this.hovered) : items[0]

      selected?.trigger()

      return
    }

    if (e.key === "t" || e.key === "T") {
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
  ): Element {
    const hoverBg = t.border
    const active = enabled && this.hovered === id

    return h_flex()
      .id(id)
      .h(ROW_H)
      .px(9)
      .gap(10)
      .rounded(7)
      .items_center()
      .flex_none()
      .text_color(enabled ? t.foreground : t.dim)
      .when(active, (el) => el.bg(hoverBg))
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(hoverBg))
          .on_hover(this.hover(id)),
      )
      .on_click((_e, cx) => {
        if (enabled) action(cx)
      })
      .child(lead)
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(hint !== "", (el) =>
        el.child(div().flex_none().max_w(96).truncate().text_size(SMALL()).text_color(t.dim).child(hint)),
      )
  }

  machineBar(t: Theme, places: readonly StartPlace[]): Element {
    const hoverBg = t.border

    return h_flex()
      .id("new-menu-machines")
      .h(30)
      .p(2)
      .mb(4)
      .gap(2)
      .rounded(8)
      .bg(t.chrome)
      .border(1)
      .border_color(t.border)
      .flex_none()
      .items_center()
      .children(
        places.map((place) => {
          const id = `new-menu-machine-${place.machine}`
          const active = place.machine === this.machine
          const hovered = !active && this.hovered === id

          return h_flex()
            .id(id)
            .flex_1()
            .min_w(0)
            .h_full()
            .px(6)
            .gap(6)
            .rounded(6)
            .items_center()
            .justify_center()
            .border(1)
            .border_color(active ? t.border : CLEAR)
            .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
            .when(!active && hovered, (el) => el.bg(hoverBg).text_color(t.foreground))
            .when(!active && !hovered, (el) => el.text_color(t.muted))
            .when(!active, (el) => el.hover((s) => s.bg(hoverBg).text_color(t.foreground)).on_hover(this.hover(id)))
            .cursor_pointer()
            .on_click((_e, cx) => this.pickMachine(place.machine, cx))
            .child(
              svg(machineIcon(place.machine))
                .size(12)
                .flex_none()
                .text_color(active || hovered ? t.foreground : t.dim),
            )
            .child(div().min_w(0).truncate().text_size(SMALL()).child(shortMachineLabel(place.machine)))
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
    const height = spaceMenuHeight(rows.length + (statusLine ? 1 : 0))

    const items: MenuAction[] = [
      { id: "new-menu-terminal", trigger: () => this.startSpaceTerminal(spaceId) },
      ...installed.map((row) => ({
        id: `new-menu-agent-${row.key}`,
        trigger: () => this.startSpaceAgent(spaceId, row.label, row.argv),
      })),
      { id: "new-menu-space", trigger: () => this.startNewSpace() },
      ...(hasSpace
        ? [
            { id: "new-menu-worktree-new", trigger: () => this.openWorktreeDialog("new", spaceId) },
            { id: "new-menu-worktree-open", trigger: () => this.openWorktreeDialog("open", spaceId) },
          ]
        : []),
    ]

    const shortcuts = installed.map((row) => () => this.startSpaceAgent(spaceId, row.label, row.argv))

    return v_flex()
      .id("vibest-new-menu")
      .min_h(0)
      .w_full()
      .h(height)
      .bg(t.popover)
      .p(5)
      .text_size(TEXT())
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.handleKey(e, cx, items, () => this.startSpaceTerminal(spaceId), shortcuts))
      .child(
        this.row(
          t,
          "new-menu-terminal",
          svg("icons/shell.svg").size(16).flex_none().text_color(t.foreground),
          "Terminal",
          () => this.startSpaceTerminal(spaceId),
          "T",
        ),
      )
      .child(div().px(9).pt(8).pb(4).text_size(SMALL()).text_color(t.dim).child("Start an agent"))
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
                row.tint
                  ? svg(row.icon)
                      .size(16)
                      .flex_none()
                      .text_color(row.enabled ? t.foreground : t.dim)
                  : image(row.icon).size(16).flex_none(),
                row.label,
                () => this.startSpaceAgent(spaceId, row.label, row.argv),
                row.hint,
                row.enabled,
              ),
            ),
          )
          .when(statusLine !== "", (el) =>
            el.child(
              div()
                .px(9)
                .py(6)
                .text_size(SMALL())
                .text_color(this.error ? t.blocked : t.dim)
                .child(statusLine),
            ),
          ),
      )
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(
        this.row(
          t,
          "new-menu-space",
          div().w(16).flex_none().text_center().text_color(t.foreground).child("+"),
          "New space",
          () => this.startNewSpace(),
        ),
      )
      .child(
        this.row(
          t,
          "new-menu-worktree-new",
          svg("mods/workspace-chrome/branch.svg")
            .size(16)
            .flex_none()
            .text_color(hasSpace ? t.foreground : t.dim),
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
          svg("mods/workspace-chrome/branch.svg")
            .size(16)
            .flex_none()
            .text_color(hasSpace ? t.foreground : t.dim),
          "Open worktree…",
          () => this.openWorktreeDialog("open", spaceId),
          "",
          hasSpace,
        ),
      )
  }

  render(): Element {
    const t = themeColors()

    if (this.isSpaceMode()) return this.renderSpace(t)

    const places = this.menuProps().places ?? []
    const hasMachinePicker = places.length > 1
    const rows = menuHarnessRows(this.choices, this.known)
    const usable = rows.filter((r) => r.enabled)

    let statusLine = this.error

    if (statusLine === "") {
      if (this.loading) statusLine = "Checking harnesses…"
      else if (rows.length === 0) statusLine = "No harnesses found"
    }

    const height = menuHeight(rows.length + (statusLine ? 1 : 0), hasMachinePicker)

    const items: MenuAction[] = [
      { id: "new-menu-terminal", trigger: () => this.startTerminal() },
      ...usable.map((row) => ({
        id: `new-menu-harness-${row.harness}`,
        trigger: () => this.startAgent(row.harness),
      })),
    ]

    const shortcuts = usable.map((row) => () => this.startAgent(row.harness))

    return v_flex()
      .id("vibest-new-menu")
      .min_h(0)
      .w_full()
      .h(height)
      .bg(t.popover)
      .p(5)
      .text_size(TEXT())
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.handleKey(e, cx, items, () => this.startTerminal(), shortcuts))
      .when(hasMachinePicker, (el) => el.child(this.machineBar(t, places)).child(div().h(1).mx(4).my(5).bg(t.border)))
      .child(
        this.row(
          t,
          "new-menu-terminal",
          svg("icons/shell.svg").size(16).flex_none().text_color(t.foreground),
          "Terminal",
          () => this.startTerminal(),
          "T",
        ),
      )
      .child(div().px(9).pt(8).pb(4).text_size(SMALL()).text_color(t.dim).child("Start an agent"))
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
                row.tint
                  ? svg(row.icon)
                      .size(16)
                      .flex_none()
                      .text_color(row.enabled ? t.foreground : t.dim)
                  : image(row.icon).size(16).flex_none(),
                row.label,
                () => this.startAgent(row.harness),
                row.hint,
                row.enabled,
              ),
            ),
          )
          .when(statusLine !== "", (el) =>
            el.child(
              div()
                .px(9)
                .py(6)
                .text_size(SMALL())
                .text_color(this.error ? t.blocked : t.dim)
                .child(statusLine),
            ),
          ),
      )
  }
}
