import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, type KeyEvent, type Modifiers } from "gpui-kit"

import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
import type { SwitcherCard } from "./switcher-cards.ts"

export interface SwitcherUi {
  readonly handle: FocusHandle
  readonly cards: readonly SwitcherCard[]
  readonly pick: number
  readonly width: number
  readonly shown: boolean
  keyDown(e: KeyEvent, cx: Context): void
  modifiers(held: Modifiers): void
  resize(width: number, cx: Context): void
  choose(index: number): void
}

const CARD_W = 200
const CARD_H = 140
const PICKED_W = 236
const PICKED_H = 164
const GAP = 16
const SLIDE = { duration: 160, easing: "ease-out" } as const
const GROW = { duration: 120, easing: "ease-out" } as const

const rowLeft = (width: number, pick: number): number => width / 2 - pick * (CARD_W + GAP) - PICKED_W / 2

const counts = (t: Theme, card: SwitcherCard): Element =>
  h_flex()
    .gap(10)
    .text_size(SMALL())
    .when(card.blocked > 0, (el) => el.child(div().text_color(t.blocked).child(`${card.blocked} need you`)))
    .when(card.working > 0, (el) => el.child(div().text_color(t.working).child(`${card.working} working`)))
    .when(card.idle > 0, (el) => el.child(div().text_color(t.muted).child(`${card.idle} idle`)))
    .when(card.blocked + card.working + card.idle === 0, (el) => el.child(div().text_color(t.dim).child("No sessions")))

const cardView = (t: Theme, ui: SwitcherUi, card: SwitcherCard, index: number): Element => {
  const picked = index === ui.pick

  return v_flex()
    .id(`switcher-card-${index}`)
    .flex_none()
    .w(picked ? PICKED_W : CARD_W)
    .h(picked ? PICKED_H : CARD_H)
    .transition("width", GROW)
    .transition("height", GROW)
    .p(12)
    .gap(6)
    .overflow_hidden()
    .rounded(RADIUS)
    .border(picked ? 2 : 1)
    .border_color(picked ? t.accent : t.border)
    .bg(picked ? t.raised : t.popover)
    .cursor_pointer()
    .on_click(() => ui.choose(index))
    .child(
      div()
        .truncate()
        .text_size(TEXT())
        .text_color(picked ? t.foreground : t.muted)
        .child(card.label),
    )
    .child(div().truncate().text_size(SMALL()).text_color(t.dim).child(card.machine))
    .child(counts(t, card))
    .when(card.latest !== null, (el) =>
      el.child(
        div()
          .truncate()
          .text_size(SMALL())
          .text_color(t.muted)
          .child(card.latest ?? ""),
      ),
    )
    .when(card.reply !== null, (el) =>
      el.child(
        div()
          .flex_1()
          .min_h(0)
          .overflow_hidden()
          .text_size(SMALL())
          .text_color(t.dim)
          .child(card.reply ?? ""),
      ),
    )
}

export const switcherView = (t: Theme, ui: SwitcherUi): Element =>
  div()
    .id("vibest-switcher")
    .relative()
    .size_full()
    .overflow_hidden()
    .track_focus(ui.handle)
    .on_key_down((e, cx) => ui.keyDown(e, cx))
    .on_key_up((e) => ui.modifiers(e.modifiers))
    .on_modifiers_changed((e) => ui.modifiers(e.modifiers))
    .on_window_mouse_move((e) => ui.modifiers(e.modifiers))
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
          .gap(GAP)
          .items_center()
          .children(ui.cards.map((card, index) => cardView(t, ui, card, index))),
      ),
    )
