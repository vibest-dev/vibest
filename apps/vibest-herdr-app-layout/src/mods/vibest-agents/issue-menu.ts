import { h_flex, Input, Popover, v_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { CHROME_ICON, HIT_BOX, icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, HEADING_HEIGHT, INLINE_GAP, PANEL_INSET, RADIUS } from "../../shared/tokens.ts"
import type { VibestIssue } from "../../shared/vibest-source.ts"
import type { IssueState } from "./issue-state.ts"
import { ISSUE_ORDER, issueLabel } from "./panel-data.ts"
import { statusIcon } from "./panel-parts.ts"

const menu = (t: Theme) =>
  v_flex()
    .w(208)
    .p(PANEL_INSET)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .shadow_md()
    .bg(t.popover)
    .text_color(t.foreground)
    .text_size(BODY)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())

const item = (t: Theme, id: string) =>
  h_flex()
    .id(id)
    .h(32)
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
    .child(Input.new(input).h(HEADING_HEIGHT).text_size(META).text_color(t.foreground))
    .children(
      ISSUE_ORDER.filter((s) => issueLabel(s).toLowerCase().includes(query)).map((status) => {
        const selected = issue ? issue.status === status : state.statuses.has(status)

        return item(t, "issue-choice-" + status)
          .on_click((_, cx) => {
            cx.stop_propagation()

            if (issue) {
              if (!selected) state.save(issue, { status })
              state.setMenu("", cx)
            } else {
              if (!state.statuses.delete(status)) state.statuses.add(status)
              state.match = 0
              state.reveal = true
              cx.notify()
            }
          })
          .child(statusIcon(t, status))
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

const trigger = (t: Theme, id: string, tip: string) =>
  h_flex()
    .id(id)
    .size(HIT_BOX)
    .flex_none()
    .items_center()
    .justify_center()
    .cursor_pointer()
    .rounded(RADIUS)
    .tooltip(tip)
    .hover((el) => el.bg(t.selected))
    .on_click((_, cx) => cx.stop_propagation())

const popover = (id: string, state: IssueState, button: Element, content: () => Element) =>
  Popover.new(id)
    .open(state.menu === id)
    .on_open_change((open, cx) => {
      if (open || state.menu === id) state.setMenu(open ? id : "", cx)
    })
    .trigger(button)
    .when(state.menu === id, (el) => el.content(content()))

export const sessionNote = (t: Theme, state: IssueState, id: string, button: Element, label: string, note: string) =>
  popover("note-" + id, state, button, () =>
    menu(t)
      .w(264)
      .gap(INLINE_GAP)
      .child(div().font_semibold().child(label))
      .child(div().text_color(t.muted).child(note)),
  )

export const statusFilter = (t: Theme, state: IssueState) =>
  popover(
    "filter-status",
    state,
    trigger(t, "issues-filter", "Filter by status")
      .when(state.statuses.size > 0, (el) => el.bg(t.selected))
      .child(
        svg("mods/vibest-agents/filter.svg")
          .size(CHROME_ICON)
          .text_color(state.statuses.size ? t.accent : t.muted),
      ),
    () => statusMenu(t, state),
  ).anchor("top_right")

const changeId = (issue: VibestIssue) => "change-status-" + issue.issueId

export const issueStatus = (t: Theme, state: IssueState, issue: VibestIssue) =>
  popover(
    changeId(issue),
    state,
    trigger(t, "issue-status-" + issue.issueId, "Change status: " + issueLabel(issue.status)).child(
      statusIcon(t, issue.status),
    ),
    () => statusMenu(t, state, issue),
  )

export const issueMenu = (t: Theme, state: IssueState, issue: VibestIssue, row: Element) =>
  popover("actions-" + issue.issueId, state, row, () =>
    menu(t)
      .child(
        item(t, "issue-actions-status")
          .on_click((_, cx) => {
            cx.stop_propagation()
            state.setMenu(changeId(issue), cx)
          })
          .child(statusIcon(t, issue.status))
          .child(div().flex_1().child("Status"))
          .child(svg(icon("chevron-right")).size(INLINE_ICON)),
      )
      .child(
        item(t, "issue-actions-rename")
          .on_click((_, cx) => {
            cx.stop_propagation()
            state.startRename(issue, cx)
          })
          .child(svg(icon("square-pen")).size(INLINE_ICON))
          .child("Rename"),
      ),
  ).mouse_button("right")
