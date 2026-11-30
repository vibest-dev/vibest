import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking } from "herdr"

import { icon } from "../../shared/icon-button.ts"
import { chooseMachine, startPlace, startRequest, startTop } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { type HarnessChoice, harnesses } from "../../shared/vibest-source.ts"

const WIDTH = 320
const ROW = 32

const machineName = (machine: string): string => (machine === LOCAL ? "This machine" : machine)

export default class Start extends View {
  choices: HarnessChoice[]
  listed: string | null
  picking: boolean
  starting: string | null
  note: string
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.choices = []
    this.listed = null
    this.picking = false
    this.starting = null
    this.note = ""
    this.cx = cx
  }

  list(machine: string): void {
    this.listed = machine
    this.choices = []
    this.cx.spawn(async (task) => {
      const choices = await harnesses(machine).catch((error: Error): HarnessChoice[] => {
        if (this.listed === machine) this.note = error.message

        return []
      })

      if (this.listed !== machine) return

      this.choices = choices
      task.notify()
    })
  }

  pick(machine: string, cx: Context): void {
    this.picking = false
    this.note = ""
    chooseMachine(machine)
    cx.notify()
  }

  start(harness: string, cx: Context): void {
    const request = startRequest()

    if (!request || this.starting) return

    this.starting = harness
    this.note = ""
    cx.spawn(async (task) => {
      await startTop(request, harness).catch((error: Error) => {
        this.note = error.message
      })
      this.starting = null
      task.notify()
    })
    cx.notify()
  }

  machineRow(t: Theme, machine: string, open: boolean | null): Element {
    return h_flex()
      .id(`machine-${machine}-${open === null ? "option" : "current"}`)
      .h(ROW)
      .px(16)
      .gap(8)
      .items_center()
      .rounded(8)
      .text_size(TEXT())
      .text_color(open === null ? t.muted : t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_, cx) => {
        if (open === null) return this.pick(machine, cx)

        this.picking = !open
        cx.notify()
      })
      .child(
        svg(icon(machine === LOCAL ? "monitor" : "server"))
          .size(16)
          .flex_none(),
      )
      .child(div().flex_1().min_w(0).truncate().child(machineName(machine)))
      .when(open !== null, (el) =>
        el.child(
          svg(icon(open ? "chevron-down" : "chevron-right"))
            .size(16)
            .flex_none(),
        ),
      )
  }

  row(t: Theme, choice: HarnessChoice): Element {
    const usable = choice.problem === null && this.starting === null

    return div()
      .id(`harness-${choice.harness}`)
      .h(ROW)
      .px(16)
      .flex()
      .items_center()
      .rounded(8)
      .border(1)
      .border_color(t.border)
      .text_size(TEXT())
      .text_color(usable ? t.foreground : t.dim)
      .when(usable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_, cx) => {
        if (usable) this.start(choice.harness, cx)
      })
      .child(this.starting === choice.harness ? `Starting ${choice.harness}…` : choice.harness)
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()
    const machine = request ? (startPlace(request)?.machine ?? null) : null

    const others =
      request && this.picking ? request.places.flatMap((p) => (p.machine === machine ? [] : [p.machine])) : []

    if (!checking() && machine !== this.listed && machine !== null) this.list(machine)

    return v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .bg(t.background)
      .child(
        v_flex()
          .w(WIDTH)
          .gap(8)
          .child(
            div()
              .text_size(TEXT())
              .font_semibold()
              .text_color(t.foreground)
              .child(request?.label ?? ""),
          )
          .child(
            div()
              .pb(8)
              .text_size(SMALL())
              .text_color(t.muted)
              .child(
                request?.fresh
                  ? "Pick a harness to start another conversation in this project."
                  : "No conversation is running. Pick a harness to start one.",
              ),
          )
          .when(machine !== null && (request?.places.length ?? 0) > 1, (el) =>
            el.child(
              v_flex()
                .rounded(8)
                .border(1)
                .border_color(t.border)
                .child(this.machineRow(t, machine ?? "", this.picking))
                .children(others.map((m) => this.machineRow(t, m, null))),
            ),
          )
          .children(this.choices.map((c) => this.row(t, c)))
          .when(this.choices.length === 0 && this.note === "" && machine !== null, (el) =>
            el.child(
              div()
                .text_size(SMALL())
                .text_color(t.dim)
                .child(`Loading harnesses on ${machineName(machine ?? "").toLowerCase()}…`),
            ),
          )
          .when(this.note !== "", (el) => el.child(div().text_size(SMALL()).text_color(t.blocked).child(this.note))),
      )
  }
}
