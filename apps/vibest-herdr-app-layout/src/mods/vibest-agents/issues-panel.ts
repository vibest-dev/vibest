import { type IssueGroup, issueResults, type IssueRow, type IssueTarget, type IssueText } from "@vibest/state/issues"
import { ISSUES_NOT_LOADED, type ProjectBundle } from "@vibest/state/panel-data"
import { isClosedIssue, issueLabel } from "@vibest/state/project-focus"
import type { ProjectMember, ProjectGroup } from "@vibest/state/project-groups"
import { relativeTime, shownStatus, STATUS_TONE } from "@vibest/state/vibest-model"
import { h_flex, Input, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { actionPill, chevron } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { CHROME_ICON, HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { showPanelPull } from "../../shared/panel-tabs.ts"
import { peekSession } from "../../shared/session-ui.ts"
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
import type { InspectorUi } from "./inspector-types.ts"
import { namedChips } from "./issue-chips.ts"
import { issueMenu, issueStatus, statusFilter } from "./issue-menu.ts"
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
    case "pr":
      if (ui.issues.pullMachine !== undefined) return showPanelPull(target.url, ui.issues.pullMachine)

      return cx.open_url(target.url)
    case "url":
      return cx.open_url(target.url)
    case "session":
      if (target.session) peekSession(target.session)
  }
}

const chip = (
  t: Theme,
  id: string,
  { label, target, note, controlName: name }: ReturnType<typeof namedChips>[number],
  ui: InspectorUi,
): Element => {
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

  const link = button(id, name)
    .disabled(!enabled)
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
    .tooltip(note ? label.value + " · " + note : label.value)
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected).text_color(t.foreground)))
    .child(mark)
    .child(highlighted(t, label, ui.issues.match))

  return link.on_click((_, cx) => {
    cx.stop_propagation()
    open(target, ui, cx)
  })
}

const issueCard = (t: Theme, row: IssueRow, ui: InspectorUi): Element => {
  const { issue, title, subtitle, chips, target } = row
  const state = ui.issues
  const board = ui.issueFilter.view === "board"
  const closed = isClosedIssue(issue.status)
  const editing = state.editing?.issueId === issue.issueId

  const issueName = `I-${issue.number}`
  const name = controlName(issueName, issue.title)

  const label = v_flex()
    .flex_1()
    .min_w(0)
    .justify_center()
    .text_size(BODY)
    .when(closed, (el) => el.text_color(t.muted))
    .child(
      (target ? div() : button("title", name).role("label").tab_stop(false))
        .when(closed, (el) => el.line_through())
        .child(highlighted(t, title, state.match)),
    )
    .when(!!subtitle, (el) => el.child(readable("subtitle", subtitle).text_size(META).text_color(t.muted).truncate()))

  const links = h_flex()
    .min_w(0)
    .flex_wrap()
    .gap(INLINE_GAP_TIGHT)
    .when(!board, (el) => el.max_w_3_5().justify_end())
    .children(namedChips(row).map((link, i) => chip(t, "issue-chip-" + issue.issueId + "-" + i, link, ui)))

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
            .child(
              Input.new(state.rename)
                .accessibility_label(controlName("Rename", issueName))
                .h(HEADING_HEIGHT)
                .text_size(BODY)
                .text_color(t.foreground),
            )
        : label,
    )
    .when(!editing && !board && chips.length > 0, (el) => el.child(links))

  const id = "issue-" + issue.issueId

  const rowControl =
    target && !editing
      ? button(id, name)
          .flex_col()
          .items_stretch()
          .cursor_pointer()
          .on_click((_, cx) => open(target, ui, cx))
      : v_flex().id(id).role("group")

  const card = rowControl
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
    .when(state.marked === issue.issueId, (el) => el.bg(t.selected))
    .hover((el) => el.bg(board ? t.selected : t.hover))
    .tooltip("I-" + issue.number + " · " + issue.title + " · " + relativeTime(issue.updatedAt, ui.now))
    .child(body)
    .when(board && !editing && chips.length > 0, (el) => el.child(links))

  return issueMenu(t, state, issue, card)
}

const heading = (t: Theme, g: IssueGroup, ui: InspectorUi): Element => {
  const board = ui.issueFilter.view === "board"

  return button("issues-" + g.key, "Toggle", issueLabel(g.status))
    .flex_none()
    .h(CARD_ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .when(!board || g.folded, (el) => el.bg(t.hover))
    .text_size(SECTION)
    .hover((s) => s.bg(hoverFill(t)))
    .cursor_pointer()
    .on_click((_, cx) => ui.toggleGroup(g.key, cx))
    .when(!board, (el) => el.child(chevron(!g.folded).text_color(t.dim)))
    .child(statusIcon(t, g.status))
    .child(div().font_semibold().text_color(t.foreground).child(issueLabel(g.status)))
    .child(readable("count", String(g.count)).text_size(META).text_color(t.dim))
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
    .role("list")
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
    .role("group")
    .flex_1()
    .min_h(0)
    .min_w(0)
    .overflow_scrollbar()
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

const newIssue = (t: Theme, { issues }: InspectorUi): void => {
  issues.title.set_value("")
  window.open_dialog(() =>
    v_flex()
      .w(360)
      .p(PANEL_INSET)
      .gap(INLINE_GAP)
      .rounded(RADIUS)
      .bg(t.background)
      .text_color(t.foreground)
      .child(div().font_semibold().text_size(SECTION).child("New issue"))
      .child(Input.new(issues.title).accessibility_label("Title").h(HEADING_HEIGHT).text_size(BODY))
      .child(
        h_flex()
          .justify_end()
          .gap(INLINE_GAP)
          .child(actionPill(t, "issue-cancel", "Cancel", "Cancel", false, false, () => window.close_dialog()))
          .child(actionPill(t, "issue-create", "Create", "Create", true, false, () => issues.create())),
      ),
  )
  issues.title.focus()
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
        .child(
          button("issues-search", "Search issues")
            .size(INLINE_ICON)
            .flex_none()
            .on_click(() => state.search.focus())
            .child(svg(icon("search")).size(INLINE_ICON)),
        )
        .child(
          Input.new(state.search)
            .accessibility_label("Search issues")
            .flex_1()
            .min_w(0)
            .h_full()
            .text_size(BODY)
            .text_color(t.foreground),
        )
        .when(state.search.value() !== "", (el) =>
          el
            .child(readable("match-count", state.count ? state.match + 1 + " of " + state.count : "0 of 0").flex_none())
            .child(
              iconButton(t, "issues-clear", "x", "Clear issue search", (cx) => {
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
        ui.issueFilter.view === "board" ? "Show issue list" : "Show issue board",
        (cx) => ui.toggleIssuesView(cx),
      ),
    )
    .child(iconButton(t, "issues-new", "plus", "New issue", () => newIssue(t, ui)))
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
  const active = state.reveal ? (state.marked ?? hits[state.match]?.issueId) : undefined
  state.reveal = false

  const body = v_flex()
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .text_size(BODY)
    .text_color(t.muted)
    .when(!!bundle?.loadFailed, (el) => el.child(readable("load-error", ISSUES_NOT_LOADED).text_size(META)))

  if (!issues.length) {
    if (bundle?.loadFailed) return body

    if (!bundle?.loadedAt) return body.child(readable("loading", "Loading issues…"))

    return body
      .items_center()
      .justify_center()
      .child(readable("empty", "Nothing to track yet").font_semibold().text_color(t.foreground))
      .child(
        readable("empty-help", "Ask your agent to create an issue and track its progress here.")
          .px(CARD_INSET_X)
          .text_center(),
      )
      .child(actionPill(t, "issues-new", "New issue", "New issue", true, false, () => newIssue(t, ui)))
  }

  body.child(toolbar(t, ui))

  if (!groups.some((g) => g.count)) return body.child(readable("no-hits", "No matching issues"))

  return body.child(ui.issueFilter.view === "board" ? board(t, groups, ui, active) : list(t, groups, ui, active))
}
