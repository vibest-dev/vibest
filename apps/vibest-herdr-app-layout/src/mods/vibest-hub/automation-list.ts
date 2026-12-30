import {
  automationNow,
  type AutomationSection,
  hasFailed,
  type HubAutomation,
  triggerLabel,
} from "@vibest/state/automations"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS, HEADING_HEIGHT } from "../../shared/tokens.ts"

export const LIST_ROW_Y = 8
const FEW = 3

interface RowView {
  readonly automation: HubAutomation
  readonly group: ProjectGroup | null
  readonly tile: Element | null
  readonly on: boolean
  readonly now: number
  readonly targetArchived?: boolean
  choose(cx: Context): void
}

export const automationRow = (t: Theme, state: VibestState, view: RowView): Element => {
  const { automation, group, tile, on, now } = view
  const disconnected = isDisconnected(state, automation.environmentId)
  const machine = environmentPlace(state, automation.environmentId).label
  const failed = !disconnected && hasFailed(automation, now)

  const facts = [
    group?.label ?? "Unknown project",
    ...(machine === null ? [] : [machine]),
    triggerLabel(automation.trigger),
  ]

  const factsText = facts.join(" · ")

  return button(`automation-${automation.automationId}`, controlName(on ? "Close" : "Show", automation.name))
    .w_full()
    .flex_row()
    .items_center()
    .gap(INLINE_GAP)
    .px(CONTROL_INSET_X)
    .py(LIST_ROW_Y)
    .rounded(RADIUS)
    .cursor_pointer()
    .when(on, (el) => el.bg(t.selected))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => {
      view.choose(cx)
    })
    .when(tile !== null, (el) => el.child(tile!))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(
          div()
            .id(`automation-name-${automation.automationId}`)
            .truncate()
            .text_size(BODY)
            .text_color(disconnected ? t.muted : t.foreground)
            .tooltip(automation.name)
            .child(automation.name),
        )
        .child(
          div()
            .id(`automation-facts-${automation.automationId}`)
            .truncate()
            .text_size(META)
            .text_color(t.muted)
            .tooltip(factsText)
            .child(factsText),
        ),
    )
    .child(
      div()
        .flex_none()
        .text_size(META)
        .text_color(failed ? destructiveColor(t) : t.muted)
        .child(disconnected ? "Disconnected" : automationNow(automation, now, view.targetArchived)),
    )
}

export const automationSection = (
  t: Theme,
  { title, items, shown }: AutomationSection,
  open: boolean,
  fold: (cx: Context) => void,
  row: (item: HubAutomation) => Element,
): Element => {
  const few = Math.max(shown, FEW)
  const folds = items.length > few

  const toggle = (): Element =>
    button(`automation-fold-${title}`, open ? `Show fewer ${title}` : `Show all ${title}`)
      .px(CONTROL_INSET_X)
      .py(LIST_ROW_Y)
      .rounded(RADIUS)
      .text_size(BODY)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => fold(cx))
      .child(open ? "Show less" : "Show all")

  return v_flex()
    .gap(2)
    .child(
      h_flex()
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .px(CONTROL_INSET_X)
        .h(HEADING_HEIGHT)
        .child(div().text_size(META).font_medium().text_color(t.muted).child(title))
        .child(div().text_size(META).text_color(t.muted).child(String(items.length))),
    )
    .when(folds && open, (el) => el.child(toggle()))
    .children((open ? items : items.slice(0, few)).map(row))
    .when(folds && !open, (el) => el.child(toggle()))
}
