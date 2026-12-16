import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, knownAgents, type Program } from "herdr"

import { chevron } from "../../shared/card.ts"
import { harnessProblem, harnessView } from "../../shared/harness-list.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { harnessRowIcon, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { chooseEnvironment, startPlace, startRequest, startTop } from "../../shared/session-ui.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
import { type EnvironmentPlace, type VibestHarness } from "../../shared/vibest-model.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"

const WIDTH = 320
const ROW = 32

const placeName = (place: EnvironmentPlace): string => place.label ?? "This machine"

export default class Start extends View {
  feed: SharedVibestState
  known: readonly Program[]
  picking: boolean
  starting: string | null
  note: string

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.picking = false
    this.starting = null
    this.note = ""
    this.known = []

    if (checking()) return

    cx.spawn(async (task) => {
      this.known = await knownAgents().catch((): Program[] => [])
      task.notify()
    })
  }

  pick(environmentId: string, cx: Context): void {
    this.picking = false
    this.note = ""
    chooseEnvironment(environmentId)
    cx.notify()
  }

  start(harness: string, cx: Context): void {
    const request = startRequest()

    if (!request || this.starting) return

    this.starting = harness
    this.note = ""
    const launching = startTop(request, harness)

    cx.spawn(async (task) => {
      await launching.catch(() => {
        this.note = `Couldn't start ${harness}`
      })
      this.starting = null
      task.notify()
    })
    cx.notify()
  }

  placeRow(t: Theme, place: EnvironmentPlace, open: boolean | null): Element {
    return h_flex()
      .id(`environment-${place.environmentId}-${open === null ? "option" : "current"}`)
      .h(ROW)
      .px(16)
      .gap(8)
      .items_center()
      .rounded(RADIUS)
      .text_size(BODY)
      .text_color(open === null ? t.muted : t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_, cx) => {
        if (open === null) return this.pick(place.environmentId, cx)

        this.picking = !open
        cx.notify()
      })
      .child(
        svg(machineIcon(place.machine === undefined ? place.environmentId : place.machine))
          .size(INLINE_ICON)
          .flex_none(),
      )
      .child(div().flex_1().min_w(0).truncate().child(placeName(place)))
      .when(open !== null, (el) => el.child(chevron(open).size(INLINE_ICON)))
  }

  row(t: Theme, harness: VibestHarness): Element {
    const problem = harnessProblem(harness.availability)
    const usable = problem === "" && this.starting === null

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
      .text_size(BODY)
      .text_color(usable ? t.foreground : t.dim)
      .when(usable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_, cx) => {
        if (usable) this.start(harness.id, cx)
      })
      .child(harnessRowIcon(harnessVisual(harness.id, this.known).icon, usable ? t.muted : t.dim))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(this.starting === harness.id ? `Starting ${harness.id}…` : harness.id),
      )
      .when(problem !== "", (el) => el.child(div().flex_none().text_size(META).child(problem)))
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()
    const place = request ? (startPlace(request) ?? null) : null
    const state = this.feed.state
    const hasConversation = projectGroups(state).some((group) => group.key === request?.key && group.tops.length > 0)

    const others = request && this.picking ? request.places.filter((p) => p.environmentId !== place?.environmentId) : []

    const listed = place === null || checking() ? null : harnessView(state, this.feed.harnesses, place.environmentId)

    const note = this.note || (listed?.failed ? "Couldn't load harnesses" : "")

    return v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .bg(t.background)
      .child(
        v_flex()
          .w_full()
          .max_w(WIDTH)
          .gap(8)
          .child(
            div()
              .pb(4)
              .text_size(TITLE)
              .font_semibold()
              .text_color(t.foreground)
              .child(request?.label ?? ""),
          )
          .child(
            div()
              .pb(8)
              .text_size(META)
              .text_color(t.muted)
              .child(
                hasConversation
                  ? "Pick a harness to start another conversation in this project."
                  : "No conversation is running. Pick a harness to start one.",
              ),
          )
          .when(place !== null && (request?.places.length ?? 0) > 1, (el) =>
            el.child(
              v_flex()
                .rounded(RADIUS)
                .border(1)
                .border_color(t.border)
                .child(this.placeRow(t, place, this.picking))
                .children(others.map((m) => this.placeRow(t, m, null))),
            ),
          )
          .children((listed?.harnesses ?? []).map((harness) => this.row(t, harness)))
          .when(listed?.loading === true && note === "", (el) =>
            el.child(
              div()
                .text_size(META)
                .text_color(t.dim)
                .child(`Loading harnesses on ${placeName(place).toLowerCase()}…`),
            ),
          )
          .when(note !== "", (el) => el.child(div().text_size(META).text_color(t.blocked).child(note))),
      )
  }
}
