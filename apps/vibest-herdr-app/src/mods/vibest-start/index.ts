import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, image, svg, View } from "gpui-kit"
import { checking } from "herdr"

import { chevron } from "../../shared/card.ts"
import { harnessProblem, harnessView } from "../../shared/harness-list.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { chooseMachine, startPlace, startRequest, startTop } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
import { LOCAL, type VibestHarness } from "../../shared/vibest-model.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"

const WIDTH = 320
const ROW = 32

const machineName = (machine: string): string => (machine === LOCAL ? "This machine" : machine)

export default class Start extends View {
  feed: SharedVibestState
  picking: boolean
  starting: string | null
  note: string

  init(_props: Record<string, never>, _cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.picking = false
    this.starting = null
    this.note = ""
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
      await startTop(request, harness).catch(() => {
        this.note = `Couldn't start ${harness}`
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
      .rounded(RADIUS)
      .text_size(TEXT())
      .text_color(open === null ? t.muted : t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_, cx) => {
        if (open === null) return this.pick(machine, cx)

        this.picking = !open
        cx.notify()
      })
      .child(svg(machineIcon(machine)).size(16).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(machineName(machine)))
      .when(open !== null, (el) => el.child(chevron(open).size(ICON)))
  }

  row(t: Theme, harness: VibestHarness): Element {
    const problem = harnessProblem(harness.availability)
    const usable = problem === "" && this.starting === null
    const visual = harnessVisual(harness.id, [])

    return div()
      .id(`harness-${harness.id}`)
      .h(ROW)
      .px(16)
      .gap(8)
      .flex()
      .items_center()
      .rounded(RADIUS)
      .border(1)
      .border_color(t.border)
      .text_size(TEXT())
      .text_color(usable ? t.foreground : t.dim)
      .when(usable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_, cx) => {
        if (usable) this.start(harness.id, cx)
      })
      .child(
        visual.tint
          ? svg(visual.icon)
              .size(16)
              .flex_none()
              .text_color(usable ? t.foreground : t.dim)
          : image(visual.icon).size(16).flex_none(),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(this.starting === harness.id ? `Starting ${visual.label}…` : visual.label),
      )
      .when(problem !== "", (el) => el.child(div().flex_none().text_size(SMALL()).child(problem)))
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()
    const machine = request ? (startPlace(request)?.machine ?? null) : null

    const others =
      request && this.picking ? request.places.flatMap((p) => (p.machine === machine ? [] : [p.machine])) : []

    const listed = machine === null || checking() ? null : harnessView(this.feed.state, this.feed.harnesses, machine)
    const note = this.note || (listed?.failed ? "Couldn't load harnesses" : "")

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
                .rounded(RADIUS)
                .border(1)
                .border_color(t.border)
                .child(this.machineRow(t, machine ?? "", this.picking))
                .children(others.map((m) => this.machineRow(t, m, null))),
            ),
          )
          .children((listed?.harnesses ?? []).map((harness) => this.row(t, harness)))
          .when(listed?.loading === true && note === "", (el) =>
            el.child(
              div()
                .text_size(SMALL())
                .text_color(t.dim)
                .child(`Loading harnesses on ${machineName(machine ?? "").toLowerCase()}…`),
            ),
          )
          .when(note !== "", (el) => el.child(div().text_size(SMALL()).text_color(t.blocked).child(note))),
      )
  }
}
