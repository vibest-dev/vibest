import { h_flex, Input, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { chevron } from "../../shared/card.ts"
import { CHROME_ICON, HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import type { ProjectMember, ProjectGroup } from "../../shared/project-groups.ts"
import { peekSession, relativeTime } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_ROW_HEIGHT,
  CARD_STACK_GAP,
  COLUMN_WIDTH,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  hoverFill,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  SECTION_GAP,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import { shownStatus, STATUS_TONE } from "../../shared/vibest-model.ts"
import type { InspectorUi } from "./inspector-types.ts"
import {
  type IssueChip,
  type IssueGroup,
  issueResults,
  type IssueRow,
  type IssueTarget,
  type IssueText,
} from "./issue-data.ts"
import { issueMenu, issueStatus, sessionNote, statusFilter } from "./issue-menu.ts"
import { isClosedIssue, ISSUES_NOT_LOADED, issueLabel, type ProjectBundle } from "./panel-data.ts"
import { noProject, statusIcon } from "./panel-parts.ts"

const highlighted = (t: Theme, text: IssueText, active: number): Element => {
  if (!text.matches.length) return div().min_w(0).truncate().child(text.value)
  const parts: Element[] = []
  let from = 0

  for (const { start, end, index } of text.matches) {
    if (start > from) parts.push(div().min_w(0).truncate().child(text.value.slice(from, start)))
    parts.push(
      div()
        .flex_none()
        .bg(t.selection)
        .when(index === active, (el) => el.bg(t.accent).text_color(t.accent_foreground))
        .child(text.value.slice(start, end)),
    )
    from = end
  }

  return h_flex()
    .min_w(0)
    .overflow_hidden()
    .children(parts)
    .child(div().min_w(0).truncate().child(text.value.slice(from)))
}

const open = (target: IssueTarget, ui: InspectorUi, cx: Context): void => {
  switch (target.type) {
    case "file":
      return ui.openArtifact(target.rel)
    case "url":
    case "pr":
      return cx.open_url(target.url)
    case "session":
      if (target.session) peekSession(target.session)
  }
}

const chip = (t: Theme, id: string, { label, target, note }: IssueChip, ui: InspectorUi): Element => {
  const enabled = note !== undefined || target.type !== "session" || target.session?.address != null

  const mark =
    target.type === "session"
      ? div()
          .size(6)
          .rounded_full()
          .flex_none()
          .bg(target.session ? t[STATUS_TONE[shownStatus(target.session)]] : t.dim)
      : svg(target.type === "pr" ? "mods/vibest-agents/pull-request.svg" : icon("file-text"))
          .size(INLINE_ICON)
          .flex_none()

  const button = h_flex()
    .id(id)
    .h(HIT_BOX)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .min_w(0)
    .max_w_full()
    .rounded_full()
    .border_1()
    .border_color(t.border)
    .text_size(META)
    .text_color(t.muted)
    .tooltip(label.value)
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected).text_color(t.foreground)))
    .on_click((_, cx) => {
      cx.stop_propagation()

      if (enabled && !note) open(target, ui, cx)
    })
    .child(mark)
    .child(highlighted(t, label, ui.issues.match))

  return note ? sessionNote(t, ui.issues, id, button, label.value, note) : button
}

const issueCard = (t: Theme, row: IssueRow, ui: InspectorUi): Element => {
  const { issue, title, subtitle, chips, target } = row
  const state = ui.issues
  const board = ui.issueFilter.view === "board"
  const closed = isClosedIssue(issue.status)
  const editing = state.editing?.issueId === issue.issueId

  const label = v_flex()
    .flex_1()
    .min_w(0)
    .justify_center()
    .text_size(BODY)
    .when(closed, (el) => el.text_color(t.muted))
    .child(
      div()
        .when(closed, (el) => el.line_through())
        .child(highlighted(t, title, state.match)),
    )
    .when(!!subtitle, (el) => el.child(div().text_size(META).text_color(t.muted).truncate().child(subtitle)))

  const links = h_flex()
    .min_w(0)
    .flex_wrap()
    .gap(INLINE_GAP_TIGHT)
    .when(!board, (el) => el.max_w_3_5().justify_end())
    .children(chips.map((link, i) => chip(t, "issue-chip-" + issue.issueId + "-" + i, link, ui)))

  const body = h_flex()
    .items_center()
    .gap(INLINE_GAP_TIGHT)
    .child(issueStatus(t, state, issue))
    .child(
      editing
        ? div()
            .flex_1()
            .min_w(0)
            .on_mouse_down("left", (_, cx) => cx.stop_propagation())
            .child(Input.new(state.rename).h(HEADING_HEIGHT).text_size(BODY).text_color(t.foreground))
        : label,
    )
    .when(!editing && !board && chips.length > 0, (el) => el.child(links))

  const card = v_flex()
    .id("issue-" + issue.issueId)
    .w_full()
    .min_w(0)
    .flex_none()
    .justify_center()
    .min_h(subtitle ? 58 : 42)
    .gap(INLINE_GAP_TIGHT)
    .px(CONTROL_INSET_X)
    .py(CARD_INSET_Y)
    .rounded(RADIUS)
    .text_color(t.foreground)
    .when(board, (el) => el.bg(t.background).border_1().border_color(t.border))
    .hover((el) => el.bg(board ? t.selected : t.hover))
    .tooltip("I-" + issue.number + " · " + issue.title + " · " + relativeTime(issue.updatedAt, ui.now))
    .when(!!target && !editing, (el) => el.cursor_pointer().on_click((_, cx) => open(target!, ui, cx)))
    .child(body)
    .when(board && !editing && chips.length > 0, (el) => el.child(links))

  return issueMenu(t, state, issue, card)
}

const heading = (t: Theme, g: IssueGroup, ui: InspectorUi): Element => {
  const board = ui.issueFilter.view === "board"

  return h_flex()
    .id("issues-" + g.key)
    .flex_none()
    .h(CARD_ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .bg(t.hover)
    .text_size(SECTION)
    .hover((s) => s.bg(hoverFill(t)))
    .cursor_pointer()
    .on_click((_, cx) => ui.toggleGroup(g.key, cx))
    .when(!board, (el) => el.child(chevron(!g.folded).text_color(t.dim)))
    .child(statusIcon(t, g.status))
    .child(div().font_semibold().text_color(t.foreground).child(issueLabel(g.status)))
    .child(div().text_size(META).text_color(t.dim).child(String(g.rows.length)))
    .when(board && !g.folded, (el) =>
      el.child(div().flex_1()).child(svg("mods/vibest-agents/eye.svg").size(CHROME_ICON).text_color(t.muted)),
    )
}

const list = (t: Theme, groups: readonly IssueGroup[], ui: InspectorUi, active?: string): Element => {
  const children: Element[] = []

  for (const g of groups) {
    children.push(heading(t, g, ui))

    if (g.folded) continue

    for (const row of g.rows) {
      if (active === row.issue.issueId) ui.issues.scroll.scroll_to_item(children.length)
      children.push(issueCard(t, row, ui))
    }
  }

  return v_flex()
    .id("issues-list")
    .flex_1()
    .min_h(0)
    .gap(2)
    .overflow_y_scrollbar()
    .track_scroll(ui.issues.scroll)
    .children(children)
}

const board = (t: Theme, groups: readonly IssueGroup[], ui: InspectorUi, active?: string): Element => {
  const folded = groups.filter((g) => g.folded)
  const visible = groups.filter((g) => !g.folded)

  return h_flex()
    .id("issues-board")
    .flex_1()
    .min_h(0)
    .min_w(0)
    .overflow_x_scrollbar()
    .track_scroll(ui.issues.scroll)
    .gap(SECTION_GAP)
    .items_start()
    .children(
      visible.map((g, index) => {
        const scroll = ui.issues.columns.get(g.status)!
        const at = g.rows.findIndex((r) => r.issue.issueId === active)

        if (at >= 0) {
          ui.issues.scroll.scroll_to_item(index)
          scroll.scroll_to_item(at)
        }

        return v_flex()
          .w(COLUMN_WIDTH + 48)
          .flex_none()
          .max_h_full()
          .p(CARD_STACK_GAP)
          .rounded(RADIUS)
          .bg(t.hover)
          .child(heading(t, g, ui))
          .child(
            v_flex()
              .id("issues-cards-" + g.status)
              .min_h(0)
              .gap(CARD_STACK_GAP)
              .overflow_y_scrollbar()
              .track_scroll(scroll)
              .children(g.rows.map((r) => issueCard(t, r, ui))),
          )
      }),
    )
    .when(folded.length > 0, (el) =>
      el.child(
        v_flex()
          .w(COLUMN_WIDTH)
          .flex_none()
          .gap(CARD_STACK_GAP)
          .children(folded.map((g) => heading(t, g, ui))),
      ),
    )
}

const toolbar = (t: Theme, ui: InspectorUi): Element => {
  const state = ui.issues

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
        .child(svg(icon("search")).size(INLINE_ICON).flex_none())
        .child(Input.new(state.search).flex_1().min_w(0).h_full().text_size(BODY).text_color(t.foreground))
        .when(state.search.value() !== "", (el) =>
          el
            .child(
              div()
                .flex_none()
                .child(state.count ? state.match + 1 + " of " + state.count : "0 of 0"),
            )
            .child(
              iconButton(t, "issues-clear", "x", (cx) => {
                state.search.set_value("")
                state.search.focus()
                cx.notify()
              }),
            ),
        ),
    )
    .child(div().flex_grow(1))
    .child(statusFilter(t, state))
    .child(
      iconButton(
        t,
        "issues-view",
        ui.issueFilter.view === "board" ? "mods/vibest-agents/view-list.svg" : "mods/vibest-agents/view-board.svg",
        (cx) => ui.toggleIssuesView(cx),
      ),
    )
}

export const issuesBody = (
  t: Theme,
  group: ProjectGroup | undefined,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  if (!group || !member) return noProject(t)
  const state = ui.issues
  const issues = bundle?.issues ?? []

  const { groups, hits } = issueResults(issues, state.details, ui.issueFilter)

  state.count = hits.length

  if (state.match >= state.count) state.match = 0
  const active = state.reveal ? hits[state.match]?.issueId : undefined
  state.reveal = false

  const body = v_flex()
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .text_size(BODY)
    .text_color(t.muted)
    .when(!!bundle?.loadFailed, (el) => el.child(div().text_size(META).child(ISSUES_NOT_LOADED)))

  if (!issues.length) {
    if (bundle?.loadFailed) return body

    if (!bundle?.loadedAt) return body.child("Loading issues…")

    return body
      .items_center()
      .justify_center()
      .child(div().font_semibold().text_color(t.foreground).child("Nothing to track yet"))
      .child(
        div().px(CARD_INSET_X).text_center().child("Ask your agent to create an issue and track its progress here."),
      )
  }

  body.child(toolbar(t, ui))

  if (!groups.some((g) => g.rows.length)) return body.child("No matching issues")

  return body.child(ui.issueFilter.view === "board" ? board(t, groups, ui, active) : list(t, groups, ui, active))
}
