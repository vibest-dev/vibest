import type { SwitcherCard } from "@vibest/state/switcher"
import { Checkbox, h_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, type KeyEvent, type Modifiers } from "gpui-kit"

import { controlName } from "../../shared/control-name.ts"
import { readable } from "../../shared/controls.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"

export interface SwitcherUi {
  readonly handle: FocusHandle
  readonly cards: readonly SwitcherCard[]
  readonly pick: number
  readonly width: number
  readonly shown: boolean
  keyDown(e: KeyEvent, cx: Context): void
  release(held: Modifiers): void
  resize(width: number, cx: Context): void
  choose(index: number): void
}

const CARD_W = 200
const PICKED_W = 236
const REPLY_LINES = 3
const GAP = 16
const SLIDE = { duration: 160, easing: "ease-out" } as const
const GROW = { duration: 120, easing: "ease-out" } as const

const rowLeft = (width: number, pick: number): number => width / 2 - pick * (CARD_W + GAP) - PICKED_W / 2

const counts = (t: Theme, card: SwitcherCard): Element =>
  h_flex()
    .gap(10)
    .text_size(META)
    .when(card.blocked > 0, (el) => el.child(readable("blocked", `${card.blocked} need you`).text_color(t.blocked)))
    .when(card.working > 0, (el) => el.child(readable("working", `${card.working} working`).text_color(t.working)))
    .when(card.idle > 0, (el) => el.child(readable("idle", `${card.idle} idle`).text_color(t.muted)))
    .when(card.blocked + card.working + card.idle === 0, (el) =>
      el.child(readable("empty", "No sessions").text_color(t.dim)),
    )

const cardView = (t: Theme, ui: SwitcherUi, card: SwitcherCard, index: number): Element => {
  const picked = index === ui.pick

  return Checkbox.new(`switcher-card-${card.key}`)
    .role("radio_button")
    .checked(picked)
    .accessibility_label(controlName(card.kind, card.label, card.machine))
    .v_flex()
    .flex_none()
    .w(picked ? PICKED_W : CARD_W)
    .transition("width", GROW)
    .p(12)
    .gap(6)
    .overflow_hidden()
    .rounded(RADIUS)
    .border(picked ? 2 : 1)
    .border_color(picked ? t.accent : t.border)
    .bg(t.popover)
    .cursor_pointer()
    .on_change(() => ui.choose(index))
    .when(picked, (el) => el.child(div().absolute().top(0).right(0).bottom(0).left(0).rounded(RADIUS).bg(t.selected)))
    .child(
      div()
        .truncate()
        .text_size(BODY)
        .text_color(picked ? t.foreground : t.muted)
        .child(card.label),
    )
    .child(div().truncate().text_size(META).text_color(t.muted).child(card.machine))
    .child(counts(t, card))
    .when(card.latest !== null, (el) =>
      el.child(
        div()
          .truncate()
          .text_size(META)
          .text_color(t.muted)
          .child(card.latest ?? ""),
      ),
    )
    .when(card.reply !== null, (el) =>
      el.child(
        div()
          .flex_none()
          .max_h(BODY_LINE_PX * REPLY_LINES)
          .overflow_hidden()
          .text_size(BODY)
          .line_height(BODY_LINE)
          .text_color(t.muted)
          .child(card.reply ?? ""),
      ),
    )
}

export const switcherView = (t: Theme, ui: SwitcherUi): Element =>
  div()
    .id("vibest-switcher")
    .role("radio_group")
    .relative()
    .size_full()
    .overflow_hidden()
    .track_focus(ui.handle)
    .on_key_down((e, cx) => ui.keyDown(e, cx))
    .on_key_up((e) => ui.release(e.modifiers))
    .on_modifiers_changed((e) => ui.release(e.modifiers))
    .on_window_mouse_move((e) => ui.release(e.modifiers))
    .on_size_change((size, cx) => ui.resize(size.width, cx))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(ui.shown, (el) =>
      el.child(
        h_flex()
          .absolute()
          .top(0)
          .bottom(0)
          .left(rowLeft(ui.width, ui.pick))
          .transition("left", SLIDE)
          .items_center()
          .child(
            h_flex()
              .items_stretch()
              .gap(GAP)
              .children(ui.cards.map((card, index) => cardView(t, ui, card, index))),
          ),
      ),
    )
