import { PULL_LABELS, PULL_STATES, pullColor, type PullState } from "@vibest/state/github-pull"
import { BLOCKER_LABELS, BLOCKERS, isDone, PROGRESS_LABELS, type PullGroup, type PullRow } from "@vibest/state/pulls"
import { relativeTime } from "@vibest/state/vibest-model"
import { Checkbox, h_flex, Input, type InputState, Popover, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { chevron, countedLabel, iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { CHROME_ICON, HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { PULL_ICONS } from "../../shared/panel-icons.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_ROW_HEIGHT,
  CARD_STACK_GAP,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_PAD,
  MENU_ROW_H,
  PANEL_INSET,
  RADIUS,
} from "../../shared/tokens.ts"

export const pullIcon = (t: Theme, state: PullState) =>
  svg(icon(PULL_ICONS[state])).size(INLINE_ICON).flex_none().text_color(pullColor(t, state))

export const lineCounts = (t: Theme, additions: number, deletions: number): Element =>
  h_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .text_size(META)
    .child(div().text_color(t.ansi2).child(`+${additions}`))
    .child(div().text_color(t.ansi1).child(`-${deletions}`))

export type FilterMenu = "" | "filter" | "status" | "blockers" | "agent"

export interface PullListUi {
  readonly now: number
  readonly groups: readonly PullGroup[]
  readonly total: number
  readonly searched: string
  readonly notice: string
  readonly loading: boolean
  readonly manyRepositories: boolean
  readonly selectedUrl: string | null
  readonly compact: boolean
  readonly search: InputState
  readonly menu: FilterMenu
  readonly states: ReadonlySet<string>
  readonly blockers: ReadonlySet<string>
  readonly agents: ReadonlySet<string>
  readonly agentNames: readonly string[]
  readonly setMenu: (menu: FilterMenu, cx: Context) => void
  readonly toggleFilter: (kind: "states" | "blockers" | "agents", value: string, cx: Context) => void
  readonly toggleGroup: (state: PullState, cx: Context) => void
  readonly open: (row: PullRow, keep: boolean) => void
  readonly refresh: ((cx: Context) => void) | null
}

const refreshButton = (t: Theme, refresh: (cx: Context) => void): Element =>
  iconButton(t, "prs-refresh", "refresh-cw", "Refresh", refresh).tooltip("Refresh")

const row = (t: Theme, ui: PullListUi, pull: PullRow): Element => {
  const done = pull.state === "merged" || pull.state === "closed"
  const number = ui.manyRepositories ? `${pull.repository} #${pull.number}` : `#${pull.number}`
  const about = pull.agent === null ? number : `${number} · ${pull.agent}`

  const states = [
    ...pull.blockers.map((blocker) => ({ label: BLOCKER_LABELS[blocker], color: t.ansi1 })),
    ...pull.progress.map((at) => ({ label: PROGRESS_LABELS[at], color: isDone(at) ? t.ansi2 : t.ansi3 })),
  ]

  const selected = ui.selectedUrl === pull.url

  return button(
    "pull-" + pull.url,
    controlName(
      `#${pull.number}`,
      [pull.title, pull.agent, ...states.map((state) => state.label)].filter(Boolean).join(", "),
    ),
  )
    .selected(selected)
    .w_full()
    .min_w(0)
    .flex_none()
    .min_h(58)
    .px(CONTROL_INSET_X)
    .py(CARD_INSET_Y)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(selected, (el) => el.bg(hoverFill(t)))
    .hover((el) => el.bg(selected ? hoverFill(t) : t.hover))
    .tooltip(`#${pull.number} · ${pull.title}`)
    .on_click((event, cx) => {
      ui.open(pull, event.click_count === 2)
      cx.notify()
    })
    .child(iconPlace(pullIcon(t, pull.state)))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .child(
          div()
            .min_w(0)
            .truncate()
            .text_size(BODY)
            .text_color(done ? t.muted : t.foreground)
            .when(done, (el) => el.line_through())
            .child(pull.title),
        )
        .child(
          h_flex()
            .min_w(0)
            .gap(INLINE_GAP)
            .overflow_hidden()
            .text_size(META)
            .child(div().min_w(0).truncate().text_color(t.muted).child(about))
            .children(states.map(({ label, color }) => div().flex_none().text_color(color).child(label))),
        ),
    )
    .when(!ui.compact, (el) => el.child(lineCounts(t, pull.additions, pull.deletions)))
    .child(
      div()
        .flex_none()
        .min_w(36)
        .text_size(META)
        .text_color(t.muted)
        .text_right()
        .child(relativeTime(pull.updatedAt, ui.now)),
    )
}

const heading = (t: Theme, ui: PullListUi, group: PullGroup): Element =>
  button("prs-group-" + group.state, group.folded ? "Expand" : "Collapse", PULL_LABELS[group.state])
    .flex_none()
    .h(CARD_ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .bg(t.hover)
    .hover((s) => s.bg(hoverFill(t)))
    .cursor_pointer()
    .on_click((_, cx) => ui.toggleGroup(group.state, cx))
    .child(iconPlace(chevron(!group.folded).text_color(t.dim)))
    .child(iconPlace(pullIcon(t, group.state)))
    .child(countedLabel(t, PULL_LABELS[group.state], group.count))

const menuBox = (t: Theme) =>
  v_flex()
    .w(208)
    .p(MENU_PAD)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .shadow_md()
    .bg(t.popover)
    .text_color(t.foreground)
    .text_size(BODY)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())

const menuItem = (t: Theme, el: Element) =>
  el
    .h(MENU_ROW_H)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))

const choices = (
  t: Theme,
  ui: PullListUi,
  kind: "states" | "blockers" | "agents",
  options: readonly { value: string; label: string; mark?: Element }[],
) => {
  const hasMarks = options.some((option) => Boolean(option.mark))

  return menuBox(t)
    .id("prs-filter-" + kind)
    .role("menu")
    .child(
      menuItem(t, button("prs-filter-back", "Back to filters").role("menu_item"))
        .text_color(t.muted)
        .on_click((_, cx) => ui.setMenu("filter", cx))
        .child(iconPlace(svg(icon("chevron-left")).size(INLINE_ICON)))
        .child("Filter"),
    )
    .when(!options.length, (el) =>
      el.child(readable("prs-filter-none", "No agents").px(CONTROL_INSET_X).text_color(t.muted)),
    )
    .children(
      options.map(({ value, label, mark }) => {
        const on = ui[kind].has(value)

        return menuItem(
          t,
          Checkbox.new(`prs-choice-${kind}-${value}`)
            .h_flex()
            .role("menu_item_check_box")
            .checked(on)
            .accessibility_label(controlName("Filter by", label)),
        )
          .on_change((_, cx) => {
            cx.stop_propagation()
            ui.toggleFilter(kind, value, cx)
          })
          .when(hasMarks, (el) => el.child(iconPlace(mark ?? div())))
          .child(div().flex_1().min_w(0).truncate().child(label))
          .child(
            div()
              .size(INLINE_ICON)
              .rounded(3)
              .border_1()
              .border_color(t.border)
              .when(on, (el) => el.child(svg(icon("check")).size_full().text_color(t.foreground))),
          )
      }),
    )
}

const filterMenu = (t: Theme, ui: PullListUi): Element => {
  if (ui.menu === "status")
    return choices(
      t,
      ui,
      "states",
      PULL_STATES.map((state) => ({ value: state, label: PULL_LABELS[state], mark: pullIcon(t, state) })),
    )

  if (ui.menu === "blockers")
    return choices(
      t,
      ui,
      "blockers",
      BLOCKERS.map((b) => ({ value: b, label: BLOCKER_LABELS[b] })),
    )

  if (ui.menu === "agent")
    return choices(
      t,
      ui,
      "agents",
      ui.agentNames.map((name) => ({ value: name, label: name })),
    )

  const section = (menu: FilterMenu, label: string, count: number) =>
    menuItem(t, button("prs-filter-" + menu, label).role("menu_item"))
      .on_click((_, cx) => ui.setMenu(menu, cx))
      .child(div().flex_1().child(label))
      .when(count > 0, (el) => el.child(div().text_size(META).text_color(t.muted).child(String(count))))
      .child(svg(icon("chevron-right")).size(INLINE_ICON).text_color(t.muted))

  return menuBox(t)
    .id("prs-filter")
    .role("menu")
    .child(
      readable("prs-filter-title", "Filter")
        .px(CONTROL_INSET_X)
        .py(CARD_INSET_Y)
        .text_size(META)
        .font_medium()
        .text_color(t.muted),
    )
    .child(section("status", "Status", ui.states.size))
    .child(section("blockers", "Blockers", ui.blockers.size))
    .child(section("agent", "Agent", ui.agents.size))
}

const toolbar = (t: Theme, ui: PullListUi): Element => {
  const filtered = ui.states.size + ui.blockers.size + ui.agents.size > 0
  const open = ui.menu !== ""

  const trigger = button("prs-filter-button", "Filter pull requests")
    .size(HIT_BOX)
    .flex_none()
    .items_center()
    .justify_center()
    .cursor_pointer()
    .rounded(RADIUS)
    .tooltip("Filter")
    .when(filtered, (el) => el.bg(t.border))
    .hover((el) => el.bg(t.hover))
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click((_, cx) => {
      cx.stop_propagation()
      ui.setMenu(open ? "" : "filter", cx)
    })
    .child(
      svg(icon("filter"))
        .size(CHROME_ICON)
        .text_color(filtered ? t.accent : t.muted),
    )

  return h_flex()
    .flex_none()
    .h(CARD_ROW_HEIGHT)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(
      h_flex()
        .flex_1()
        .max_w(320)
        .min_w(0)
        .h(HEADING_HEIGHT)
        .px(PANEL_INSET)
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .rounded(RADIUS)
        .border_1()
        .border_color(t.border)
        .text_size(META)
        .text_color(t.muted)
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .child(
          button("prs-search-icon", "Search pull requests")
            .size(INLINE_ICON)
            .flex_none()
            .on_click(() => ui.search.focus())
            .child(svg(icon("search")).size(INLINE_ICON)),
        )
        .child(
          Input.new(ui.search)
            .accessibility_label("Search pull requests")
            .flex_1()
            .min_w(0)
            .h_full()
            .text_size(BODY)
            .text_color(t.foreground),
        ),
    )
    .child(div().flex_grow(1))
    .child(
      Popover.new("prs-filter-popover")
        .anchor("top_right")
        .open(open)
        .on_open_change((next, cx) => {
          if (!next && open) ui.setMenu("", cx)
        })
        .trigger(trigger)
        .when(open, (el) => el.content(filterMenu(t, ui))),
    )
    .when(ui.refresh !== null, (el) => el.child(refreshButton(t, ui.refresh!)))
}

export const pullListView = (t: Theme, ui: PullListUi): Element => {
  const body = v_flex()
    .id("prs-list-pane")
    .size_full()
    .min_h(0)
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .bg(t.background)
    .text_size(BODY)
    .text_color(t.muted)

  if (!ui.total) {
    if (ui.notice)
      return body.child(
        h_flex()
          .items_center()
          .gap(INLINE_GAP_TIGHT)
          .child(readable("prs-note", ui.notice).flex_1().min_w(0).px(CONTROL_INSET_X))
          .when(ui.refresh !== null, (el) => el.child(refreshButton(t, ui.refresh!))),
      )

    if (ui.loading) return body.child(readable("prs-loading", "Loading pull requests…").px(CONTROL_INSET_X))

    return body
      .items_center()
      .justify_center()
      .child(readable("prs-empty", "No pull requests yet").text_size(TITLE).font_semibold().text_color(t.foreground))
      .child(
        readable("prs-empty-help", "Pull requests opened on GitHub for this project show up here.")
          .px(CARD_INSET_X)
          .text_center(),
      )
  }

  const rows: Element[] = []

  for (const group of ui.groups) {
    rows.push(heading(t, ui, group))

    if (!group.folded) rows.push(...group.rows.map((pull) => row(t, ui, pull)))
  }

  return body
    .child(toolbar(t, ui))
    .when(!!ui.notice, (el) => el.child(readable("prs-note", ui.notice).px(CONTROL_INSET_X).text_size(BODY)))
    .child(
      rows.length
        ? v_flex().id("prs-list").role("list").flex_1().min_h(0).gap(2).overflow_y_scrollbar().children(rows)
        : readable("prs-no-hits", "No matching pull requests").px(CONTROL_INSET_X),
    )
    .when(!!ui.searched, (el) =>
      el.child(readable("prs-searched", ui.searched).px(CONTROL_INSET_X).text_size(BODY).text_color(t.muted)),
    )
}
