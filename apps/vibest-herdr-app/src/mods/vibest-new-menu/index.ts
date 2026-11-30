import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, image, svg, View } from "gpui-kit"
import { checking, closeOverlay, knownAgents, type Program, props, setShared, shared } from "herdr"

import { icon } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { requestNewAgent, requestNewTerminal, type StartPlace } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { type HarnessChoice, harnesses } from "../../shared/vibest-source.ts"
import { menuHarnessRows, menuHeight } from "./menu-data.ts"

const HARNESS_CACHE = "vibest.new-menu.harnesses"
const AGENT_CACHE = "vibest.new-menu.agents"
const ROW_H = 31

interface NewMenuProps {
  readonly overlay?: string
  readonly projectKey?: string
  readonly label?: string
  readonly places?: readonly StartPlace[]
  readonly machine?: string
}

const machineLabel = (machine: string): string => (machine === LOCAL ? "This machine" : machine)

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

const readAgentCache = (): Record<string, readonly Program[]> => {
  const raw = shared(AGENT_CACHE)

  if (!raw) return {}

  try {
    const parsed: Record<string, readonly Program[]> = JSON.parse(String(raw))

    return parsed ?? {}
  } catch {
    return {}
  }
}

const writeAgentCache = (machine: string, list: readonly Program[]): void => {
  const next = { ...readAgentCache(), [machine]: list }

  setShared(AGENT_CACHE, JSON.stringify(next))
}

export default class VibestNewMenu extends View {
  handle: FocusHandle
  machine: string
  pickingMachine: boolean
  choices: readonly HarnessChoice[]
  known: readonly Program[]
  loading: boolean
  error: string
  loadedMachine: string | null
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    const menuProps = this.menuProps()
    const initial = menuProps.machine ?? menuProps.places?.[0]?.machine ?? LOCAL

    this.handle = cx.focus_handle()
    this.machine = initial
    this.pickingMachine = false
    this.choices = []
    this.known = []
    this.loading = false
    this.error = ""
    this.loadedMachine = null
    this.cx = cx

    if (checking()) return

    this.handle.focus()
    this.load(initial)
  }

  menuProps(): NewMenuProps {
    const raw: NewMenuProps | null | undefined = props()

    return raw ?? {}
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

  pickMachine(machine: string, cx: Context): void {
    this.machine = machine
    this.pickingMachine = false
    this.load(machine)
    cx.notify()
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
    return h_flex()
      .id(id)
      .h(ROW_H)
      .px(9)
      .gap(10)
      .rounded(7)
      .items_center()
      .flex_none()
      .text_color(enabled ? t.foreground : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected)))
      .on_click((_e, cx) => {
        if (enabled) action(cx)
      })
      .child(lead)
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(hint !== "", (el) =>
        el.child(div().flex_none().max_w(96).truncate().text_size(SMALL()).text_color(t.dim).child(hint)),
      )
  }

  render(): Element {
    const t = themeColors()
    const places = this.menuProps().places ?? []
    const hasMachinePicker = places.length > 1
    const otherMachines = this.pickingMachine ? places.filter((p) => p.machine !== this.machine) : []
    const rows = menuHarnessRows(this.choices, this.known)
    const usable = rows.filter((r) => r.enabled)

    const statusLine =
      this.error || (this.loading ? "Checking harnesses…" : rows.length === 0 ? "No harnesses found" : "")

    const height = menuHeight(rows.length + (statusLine ? 1 : 0), hasMachinePicker, otherMachines.length)

    return v_flex()
      .id("vibest-new-menu")
      .min_h(0)
      .w_full()
      .h(height)
      .bg(t.popover)
      .p(5)
      .text_size(TEXT())
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") {
          this.close()

          return
        }

        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return

        if (e.key === "t" || e.key === "T" || e.key === "enter") {
          this.startTerminal()

          return
        }

        const picked = /^[1-9]$/.test(e.key) ? usable[Number(e.key) - 1] : undefined

        if (picked) this.startAgent(picked.harness)
      })
      .when(hasMachinePicker, (el) =>
        el
          .child(
            h_flex()
              .id("new-menu-machine")
              .h(ROW_H)
              .px(9)
              .gap(10)
              .rounded(7)
              .items_center()
              .flex_none()
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.selected))
              .on_click((_e, cx) => {
                this.pickingMachine = !this.pickingMachine
                cx.notify()
              })
              .child(svg(machineIcon(this.machine)).size(14).flex_none().text_color(t.muted))
              .child(div().flex_1().min_w(0).truncate().child(machineLabel(this.machine)))
              .child(
                svg(icon(this.pickingMachine ? "chevron-down" : "chevron-right"))
                  .size(14)
                  .flex_none()
                  .text_color(t.dim),
              ),
          )
          .children(
            otherMachines.map((place) =>
              this.row(
                t,
                `new-menu-machine-${place.machine}`,
                svg(machineIcon(place.machine)).size(14).flex_none().text_color(t.dim),
                machineLabel(place.machine),
                (cx) => this.pickMachine(place.machine, cx),
              ),
            ),
          )
          .child(div().h(1).mx(4).my(5).bg(t.border)),
      )
      .child(
        this.row(
          t,
          "new-menu-terminal",
          svg("icons/shell.svg").size(14).flex_none().text_color(t.foreground),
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
                      .size(14)
                      .flex_none()
                      .text_color(row.enabled ? t.foreground : t.dim)
                  : image(row.icon).size(14).flex_none(),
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
