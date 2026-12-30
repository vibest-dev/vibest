import type { IssueParts } from "@vibest/state/issues"
import { fullDate } from "@vibest/state/library"
import { ISSUES_NOT_LOADED } from "@vibest/state/panel-data"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import { relativeTime } from "@vibest/state/vibest-model"
import { h_flex, Input, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { backButton, listToggleButton, type PageEdge } from "../../shared/beside.ts"
import { actionPill } from "../../shared/card.ts"
import { readable } from "../../shared/controls.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { issueSections } from "../../shared/issue-body.ts"
import { showPanelPull } from "../../shared/panel-tabs.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  SECTION_GAP,
  TOOLBAR_HEIGHT,
} from "../../shared/tokens.ts"
import { issueStatusBadge, startAgent } from "./issue-menu.ts"
import type { IssueState } from "./issue-state.ts"
import { paneText } from "./panel-parts.ts"

const READ_MAX = 760

export interface IssuePageUi {
  readonly ref: FileIssue
  readonly issue: VibestIssue | null
  readonly loading: boolean
  readonly loadFailed: boolean
  readonly state: IssueState
  readonly parts: IssueParts
  readonly edge: PageEdge | null
  readonly endedOpen: boolean
  readonly pullMachine: string | null | undefined
  readonly now: number
  toggleEnded(cx: Context): void
  openArtifact(rel: string): void
}

const barShell = (edge: PageEdge | null, t: Theme) =>
  h_flex()
    .flex_none()
    .w_full()
    .min_h(TOOLBAR_HEIGHT)
    .pl(edge?.kind === "back" ? 0 : CONTROL_INSET_X)
    .flex_wrap()
    .gap(INLINE_GAP)
    .items_center()
    .when(edge?.kind === "back", (el) =>
      el.child(backButton(t, "issue-back", (cx) => edge!.kind === "back" && edge!.onBack(cx))),
    )

const toggleControl = (edge: PageEdge | null, t: Theme): Element | null =>
  edge?.kind === "toggle" ? listToggleButton(t, "issues-toggle-list", edge.shown, (cx) => edge.onToggle(cx)) : null

export const issuePageView = (t: Theme, ui: IssuePageUi): Element => {
  const { issue, edge, state, parts, now } = ui
  const toggle = toggleControl(edge, t)
  const scope = edge === null ? "kept" : "list"

  if (issue === null) {
    const top = barShell(edge, t)
      .px(PANEL_INSET)
      .child(div().flex_1())
      .when(toggle !== null, (el) => el.child(toggle!))

    return v_flex()
      .id(`${scope}-page-${ui.ref.issueId}`)
      .size_full()
      .min_h(0)
      .child(top)
      .child(paneText(t, ui.loadFailed ? ISSUES_NOT_LOADED : "Loading issue…"))
  }

  const editing = state.editing?.issueId === issue.issueId && state.editingOnPage

  const header = barShell(edge, t)
    .child(issueStatusBadge(t, state, issue))
    .child(div().flex_1().min_w(0).text_size(META).text_color(t.muted).child(`I-${issue.number}`))
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .gap(INLINE_GAP)
        .child(
          actionPill(t, "issue-page-start", "Start an agent", "Start an agent", false, state.away, () =>
            startAgent(state, issue),
          ),
        )
        .child(
          h_flex()
            .flex_none()
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .child(
              iconButton(t, "issue-page-rename", "square-pen", "Rename", (cx) =>
                state.startRename(issue, cx, true),
              ).tooltip("Rename"),
            )
            .when(toggle !== null, (el) => el.child(toggle!)),
        ),
    )

  const titleEl = editing
    ? div()
        .w_full()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(
          Input.new(state.rename)
            .accessibility_label(`Rename I-${issue.number}`)
            .h(HEADING_HEIGHT + 4)
            .text_size(TITLE)
            .text_color(t.foreground),
        )
    : div().w_full().whitespace_normal().text_size(TITLE).font_semibold().text_color(t.foreground).child(issue.title)

  const head = v_flex()
    .w_full()
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .child(titleEl)
    .child(
      div()
        .w_full()
        .whitespace_normal()
        .text_size(META)
        .text_color(t.muted)
        .child(`Changed ${relativeTime(issue.updatedAt, now)} · Made on ${fullDate(issue.createdAt)}`),
    )

  const sections = issueSections(t, {
    prefix: "issue",
    issueId: issue.issueId,
    parts,
    endedOpen: ui.endedOpen,
    now,
    toggleEnded: ui.toggleEnded,
    openFile: (rel) => ui.openArtifact(rel),
    openPull: (url, cx) => {
      if (ui.pullMachine !== undefined) showPanelPull(url, ui.pullMachine)
      else cx.open_url(url)
    },
  })

  const body = v_flex()
    .w_full()
    .max_w(READ_MAX)
    .gap(SECTION_GAP * 2)
    .pt(INLINE_GAP_TIGHT)
    .pb(SECTION_GAP * 2)
    .child(head)
    .children(sections)
    .when(sections.length === 0, (el) =>
      el.child(
        readable("issue-page-empty", "No agent, file or pull request yet.")
          .px(CONTROL_INSET_X)
          .text_size(BODY)
          .text_color(t.muted),
      ),
    )

  return v_flex()
    .id(`${scope}-page-${issue.issueId}`)
    .size_full()
    .min_h(0)
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .child(header)
    .child(v_flex().id(`issue-page-${issue.issueId}`).flex_1().min_h(0).overflow_y_scrollbar().child(body))
}
