import { harnessProblem, harnessView } from "@vibest/view-model/harness-list"
import { projectGroups } from "@vibest/view-model/project-groups"
import { type EnvironmentPlace, type VibestHarness } from "@vibest/view-model/vibest-model"
import { v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, knownAgents, type Program, props } from "herdr"

import { chevron } from "../../shared/card.ts"
import { environmentName, withControlNames } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { harnessRowIcon, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { chooseEnvironment, projectHomeKey, startPlace, startRequest, startTop } from "../../shared/session-ui.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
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
  home: boolean

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.home = props()?.home === true
    this.feed = new SharedVibestState()
    this.picking = false
    this.starting = null
    this.note = ""
    this.known = []

    if (checking() || this.home) return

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
    const name = environmentName(place, "This machine")

    return button(
      `environment-${place.environmentId}`,
      open === null ? "Use environment" : "Choose environment",
      open === null ? name : undefined,
    )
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
      .child(readable("environment-name", placeName(place), name).flex_1().min_w(0).truncate())
      .when(open !== null, (el) => el.child(chevron(open).size(INLINE_ICON)))
  }

  row(t: Theme, harness: VibestHarness, icon: string, name: string): Element {
    const problem = harnessProblem(harness.availability)
    const usable = problem === "" && this.starting === null

    return button(`harness-${harness.id}`, "Start", name)
      .disabled(!usable)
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
      .on_click((_, cx) => this.start(harness.id, cx))
      .child(harnessRowIcon(icon, usable ? t.muted : t.dim))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(this.starting === harness.id ? `Starting ${harness.id}…` : harness.id),
      )
      .when(problem !== "", (el) => el.child(readable("unavailable", problem).flex_none().text_size(META)))
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()

    if (this.home) {
      const key = projectHomeKey()
      const group = projectGroups(this.feed.state).find((g) => g.key === key)

      return v_flex()
        .size_full()
        .items_center()
        .justify_center()
        .gap(8)
        .child(
          div()
            .text_size(TITLE)
            .font_semibold()
            .text_color(t.foreground)
            .child(group?.label ?? ""),
        )
        .child(div().text_size(META).text_color(t.muted).child("No conversation is running."))
    }

    const place = request ? (startPlace(request) ?? null) : null
    const state = this.feed.state
    const hasConversation = projectGroups(state).some((group) => group.key === request?.key && group.tops.length > 0)

    const others = request && this.picking ? request.places.filter((p) => p.environmentId !== place?.environmentId) : []

    const listed = place === null || checking() ? null : harnessView(state, this.feed.harnesses, place.environmentId)

    const rows = withControlNames(
      (listed?.harnesses ?? []).map((harness) => ({ harness, visual: harnessVisual(harness.id, this.known) })),
      (row) => row.visual.label,
    )

    const note = this.note || (listed?.failed ? "Couldn't load harnesses" : "")

    return v_flex()
      .size_full()
      .px(16)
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
          .children(rows.map((row) => this.row(t, row.harness, row.visual.icon, row.controlName)))
          .when(listed?.loading === true && note === "", (el) =>
            el.child(
              div()
                .text_size(META)
                .text_color(t.dim)
                .child(`Loading harnesses on ${placeName(place).toLowerCase()}…`),
            ),
          )
          .when(note !== "", (el) => el.child(readable("launch-note", note).text_size(META).text_color(t.blocked))),
      )
  }
}
