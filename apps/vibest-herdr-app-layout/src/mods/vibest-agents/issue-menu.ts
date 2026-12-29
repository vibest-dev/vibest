import { ISSUE_ORDER, issueLabel } from "@vibest/state/project-focus"
import type { VibestIssue } from "@vibest/state/project-focus"
import { issueTask } from "@vibest/state/start"
import { Checkbox, Input, Popover, v_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { CHROME_ICON, HIT_BOX, icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { startWithTask } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { hoverOnGround, type Theme } from "../../shared/theme-colors.ts"
import {
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_PAD,
  MENU_ROW_H,
  RADIUS,
  MENU_ITEM_RADIUS,
  TAG_HEIGHT,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import type { IssueState } from "./issue-state.ts"
import { statusIcon } from "./panel-parts.ts"

const menu = (t: Theme) =>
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

const item = (t: Theme, row: Element) =>
  row
    .h(MENU_ROW_H)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .hover((el) => el.bg(t.hover))

const statusMenu = (t: Theme, state: IssueState, issue?: VibestIssue) => {
  const input = issue ? state.statusSearch : state.filterSearch
  const query = input.value().toLowerCase().trim()

  return menu(t)
    .id("issue-status-menu")
    .role("menu")
    .child(
      Input.new(input)
        .accessibility_label(issue ? controlName("Search statuses for", `I-${issue.number}`) : "Filter statuses")
        .h(HEADING_HEIGHT)
        .text_size(BODY)
        .text_color(t.foreground),
    )
    .children(
      ISSUE_ORDER.filter((s) => issueLabel(s).toLowerCase().includes(query)).map((status) => {
        const selected = issue ? issue.status === status : state.statuses.has(status)

        const choice = Checkbox.new("issue-choice-" + status)
          .h_flex()
          .role(issue ? "menu_item_radio" : "menu_item_check_box")
          .checked(selected)
          .accessibility_label(controlName(issue ? `Set I-${issue.number} to` : "Filter by", issueLabel(status)))

        return item(t, choice)
          .on_change((_, cx) => {
            cx.stop_propagation()

            if (issue) {
              if (!selected) state.save(issue, { status })
              state.setMenu("", cx)
            } else {
              if (!state.statuses.delete(status)) state.statuses.add(status)
              state.searchFolds.clear()
              state.match = 0
              state.reveal = true
              cx.notify()
            }
          })
          .child(iconPlace(statusIcon(t, status, INLINE_ICON)))
          .child(div().flex_1().child(issueLabel(status)))
          .child(
            div()
              .size(INLINE_ICON)
              .rounded(3)
              .when(!issue, (el) => el.border_1().border_color(t.border))
              .when(selected, (el) => el.child(svg(icon("check")).size_full().text_color(t.foreground))),
          )
      }),
    )
}

const trigger = (t: Theme, id: string, name: string, tip = name) =>
  button(id, name)
    .size(HIT_BOX)
    .flex_none()
    .items_center()
    .justify_center()
    .cursor_pointer()
    .rounded(RADIUS)
    .tooltip(tip)
    .hover((el) => el.bg(hoverOnGround(t)))

const popover = (id: string, state: IssueState, trigger: Element, content: () => Element) =>
  Popover.new(id)
    .open(state.menu === id)
    .on_open_change((open, cx) => {
      if (open || state.menu === id) state.setMenu(open ? id : "", cx)
    })
    .trigger(trigger)
    .when(state.menu === id, (el) => el.content(content()))

const clickPopover = (id: string, state: IssueState, trigger: Element, content: () => Element) => {
  const toggle = trigger
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click((_, cx) => {
      cx.stop_propagation()
      state.setMenu(state.menu === id ? "" : id, cx)
    })

  return popover(id, state, toggle, content)
}

export const statusFilter = (t: Theme, state: IssueState) =>
  clickPopover(
    "filter-status",
    state,
    trigger(t, "issues-filter", "Filter by status")
      .when(state.statuses.size > 0, (el) => el.bg(t.border))
      .child(
        svg(icon("filter"))
          .size(CHROME_ICON)
          .text_color(state.statuses.size ? t.accent : t.muted),
      ),
    () => statusMenu(t, state),
  ).anchor("top_right")

const changeId = (issue: VibestIssue) => "change-status-" + issue.issueId

export const issueStatus = (t: Theme, state: IssueState, issue: VibestIssue) =>
  clickPopover(
    changeId(issue),
    state,
    trigger(
      t,
      "issue-status-" + issue.issueId,
      controlName("Change status for", `I-${issue.number}`),
      "Change status: " + issueLabel(issue.status),
    ).child(statusIcon(t, issue.status)),
    () => statusMenu(t, state, issue),
  )

export const issueStatusBadge = (t: Theme, state: IssueState, issue: VibestIssue) =>
  clickPopover(
    `page-${changeId(issue)}`,
    state,
    button("issue-page-status", controlName("Change status:", issueLabel(issue.status)))
      .h(TAG_HEIGHT)
      .px(TAG_INSET_X)
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .rounded(MENU_ITEM_RADIUS)
      .bg(t.hover)
      .hover((el) => el.bg(hoverOnGround(t)))
      .cursor_pointer()
      .tooltip("Change status")
      .child(statusIcon(t, issue.status, INLINE_ICON))
      .child(div().text_size(META).font_medium().text_color(t.foreground).child(issueLabel(issue.status)))
      .child(svg(icon("chevron-down")).size(INLINE_ICON).flex_none().text_color(t.muted)),
    () => statusMenu(t, state, issue),
  )

export const startAgent = ({ projectId, environmentId }: IssueState, { issueId, number, title }: VibestIssue): void => {
  const { chosen } = panelProject()

  if (chosen)
    startWithTask(
      chosen.group,
      { ...issueTask(number, title), issue: { issueId, projectId, environmentId } },
      environmentId,
    )
}

export const issueMenu = (t: Theme, state: IssueState, issue: VibestIssue, row: Element) =>
  popover("actions-" + issue.issueId, state, row, () =>
    menu(t)
      .id("issue-actions")
      .role("menu")
      .child(
        item(t, button("issue-actions-status", "Status for", `I-${issue.number}`).role("menu_item"))
          .on_click((_, cx) => {
            cx.stop_propagation()
            state.setMenu(changeId(issue), cx)
          })
          .child(statusIcon(t, issue.status))
          .child(div().flex_1().child("Status"))
          .child(svg(icon("chevron-right")).size(INLINE_ICON)),
      )
      .child(
        item(t, button("issue-actions-rename", "Rename", `I-${issue.number}`).role("menu_item"))
          .on_click((_, cx) => {
            cx.stop_propagation()
            state.startRename(issue, cx)
          })
          .child(svg(icon("square-pen")).size(INLINE_ICON))
          .child("Rename"),
      )
      .child(
        item(t, button("issue-actions-start", "Start an agent on", `I-${issue.number}`).role("menu_item"))
          .on_click((_, cx) => {
            cx.stop_propagation()
            state.setMenu("", cx)
            startAgent(state, issue)
          })
          .child(svg(icon("terminal")).size(INLINE_ICON))
          .child("Start an agent"),
      ),
  ).mouse_button("right")
