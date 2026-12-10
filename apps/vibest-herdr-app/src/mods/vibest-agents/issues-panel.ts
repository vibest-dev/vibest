import { h_flex, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { card, chevron } from "../../shared/card.ts"
import { ICON, iconButton } from "../../shared/icon-button.ts"
import type { MachineMember, ProjectGroup } from "../../shared/project-groups.ts"
import { relativeTime, showSession } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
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
} from "../../shared/tokens.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import type { VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import { attentionSection } from "./attention-card.ts"
import type { InspectorUi } from "./inspector-types.ts"
import {
  artifactRelPath,
  type BundleFailure,
  groupIssues,
  isClosedIssue,
  ISSUES_NOT_LOADED,
  type IssueBoard,
  issueBoard,
  type IssueGroup,
  issueLabel,
  openIssueCount,
  type ProjectBundle,
  sessionChipInfo,
} from "./panel-data.ts"
import { chipButton, elsewhere, noProject, statusIcon } from "./panel-parts.ts"

const TEXT_INDENT = ICON + INLINE_GAP

const FAILURES: Readonly<Record<BundleFailure, string>> = {
  load: ISSUES_NOT_LOADED,
  reply: "Couldn't send the reply",
  dismiss: "Couldn't dismiss the item",
}

const COLUMN_MIN_HEIGHT = 120

const issueCard = (t: Theme, issue: VibestIssue, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const hasLinks = issue.sessions.length > 0 || issue.artifacts.length > 0
  const closed = isClosedIssue(issue.status)

  return card(t, v_flex().id(`issue-${issue.issueId}`).flex_none(), "raised")
    .gap(CARD_PART_GAP)
    .child(
      h_flex()
        .gap(INLINE_GAP)
        .items_center()
        .child(statusIcon(t, issue.status))
        .child(div().flex_1().text_size(SMALL()).text_color(t.dim).child(`I-${issue.number}`))
        .child(div().flex_none().text_size(SMALL()).text_color(t.dim).child(relativeTime(issue.updatedAt, ui.now))),
    )
    .child(
      div()
        .pl(TEXT_INDENT)
        .text_size(TEXT())
        .text_color(closed ? t.muted : t.foreground)
        .when(closed, (el) => el.line_through())
        .child(issue.title),
    )
    .when(hasLinks, (el) =>
      el.child(
        h_flex()
          .pl(TEXT_INDENT)
          .gap(INLINE_GAP_TIGHT)
          .flex_wrap()
          .items_center()
          .children(
            issue.sessions.map((sessionId, idx) => {
              const info = sessionChipInfo(sessionId, group?.sessions ?? [])

              return chipButton(
                t,
                `issue-ses-${issue.issueId}-${idx}`,
                info.label,
                "terminal",
                info.session?.terminal ? () => showSession(info.session!, group) : null,
              )
            }),
          )
          .children(
            issue.artifacts.map((ref, idx) => {
              const rel = artifactRelPath(ref)

              return chipButton(
                t,
                `issue-art-${issue.issueId}-${idx}`,
                rel ?? ref,
                "file-text",
                rel === null ? null : () => ui.openArtifact(rel),
              )
            }),
          ),
      ),
    )
}

const statusHeading = (t: Theme, status: VibestIssueStatus, count: number | null): Element =>
  h_flex()
    .gap(INLINE_GAP)
    .items_center()
    .text_size(TEXT())
    .child(statusIcon(t, status))
    .child(div().font_medium().text_color(t.foreground).child(issueLabel(status)))
    .when(count !== null, (el) => el.child(div().text_size(SMALL()).text_color(t.dim).child(String(count))))

const columnKey = (status: VibestIssueStatus): string => `column-${status}`

const boardColumn = (t: Theme, g: IssueGroup, group: ProjectGroup | undefined, ui: InspectorUi): Element =>
  v_flex()
    .w(COLUMN_WIDTH)
    .flex_none()
    .min_h(COLUMN_MIN_HEIGHT)
    .p(CARD_STACK_GAP)
    .gap(CARD_STACK_GAP)
    .rounded(RADIUS)
    .bg(t.hover)
    .child(
      div()
        .id(`issues-column-${g.status}`)
        .px(CONTROL_INSET_X)
        .h(HEADING_HEIGHT)
        .flex()
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .hover((el) => el.bg(hoverFill(t)))
        .on_click((_e, cx) => ui.toggleGroup(columnKey(g.status), cx))
        .child(statusHeading(t, g.status, g.issues.length)),
    )
    .children(g.issues.map((issue) => issueCard(t, issue, group, ui)))

const foldedColumn = (t: Theme, g: IssueGroup, ui: InspectorUi): Element =>
  div()
    .id(`issues-folded-${g.status}`)
    .px(CARD_INSET_X)
    .h(CARD_ROW_HEIGHT)
    .flex()
    .items_center()
    .rounded(RADIUS)
    .bg(t.hover)
    .cursor_pointer()
    .hover((el) => el.bg(hoverFill(t)))
    .on_click((_e, cx) => ui.toggleGroup(columnKey(g.status), cx))
    .child(statusHeading(t, g.status, g.issues.length > 0 ? g.issues.length : null))

const issuesBoard = (t: Theme, board: IssueBoard, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const all: readonly IssueGroup[] = [
    ...board.columns,
    ...board.empty.map((status): IssueGroup => ({ status, issues: [] })),
  ]

  const unfolded = all.filter((g) => g.issues.length > 0 !== ui.flipped.has(columnKey(g.status)))
  const folded = all.filter((g) => !unfolded.includes(g))

  return h_flex()
    .id("issues-board")
    .flex_none()
    .gap(SECTION_GAP)
    .items_start()
    .overflow_x_scrollbar()
    .children(unfolded.map((g) => boardColumn(t, g, group, ui)))
    .when(folded.length > 0, (el) =>
      el.child(
        v_flex()
          .w(COLUMN_WIDTH)
          .flex_none()
          .gap(CARD_STACK_GAP)
          .children(folded.map((g) => foldedColumn(t, g, ui))),
      ),
    )
}

const issueSection = (t: Theme, g: IssueGroup, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const open = isClosedIssue(g.status) === ui.flipped.has(g.status)

  return v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(
      h_flex()
        .id(`issues-${g.status}`)
        .h(HEADING_HEIGHT)
        .px(CARD_INSET_X)
        .gap(INLINE_GAP)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => ui.toggleGroup(g.status, cx))
        .child(statusHeading(t, g.status, g.issues.length))
        .child(div().flex_1())
        .child(chevron(open).text_color(t.dim)),
    )
    .when(open, (el) => el.children(g.issues.map((issue) => issueCard(t, issue, group, ui))))
}

const issuesToolbar = (t: Theme, open: number, ui: InspectorUi): Element =>
  h_flex()
    .flex_none()
    .h(HEADING_HEIGHT)
    .pl(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .child(div().flex_1().text_size(SMALL()).text_color(t.dim).child(`${open} open`))
    .child(
      iconButton(t, "issues-view", ui.issuesView === "board" ? "layers" : "sidebar", (cx) => ui.toggleIssuesView(cx)),
    )

export const issuesBody = (
  t: Theme,
  group: ProjectGroup | undefined,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  if (!group || !member) return noProject(t)

  if (member.machine !== LOCAL) return elsewhere(t)

  const issues = bundle?.issues ?? []
  const attention = bundle?.attention ?? []
  const groups = groupIssues(issues)
  const issuesById = new Map(issues.map((issue) => [issue.issueId, issue]))
  const loading = bundle ? bundle.loading && bundle.loadedAt === 0 : true
  const note = bundle?.failure ? FAILURES[bundle.failure] : ""

  return v_flex()
    .id("issues-list")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(SECTION_GAP)
    .overflow_y_scrollbar()
    .when(attention.length > 0, (el) => el.child(attentionSection(t, attention, issuesById, group, ui)))
    .when(note !== "", (el) => el.child(div().px(CARD_INSET_X).text_size(SMALL()).text_color(t.dim).child(note)))
    .when(loading, (el) =>
      el.child(div().px(CARD_INSET_X).text_size(TEXT()).text_color(t.dim).child("Loading issues…")),
    )
    .when(!loading && note === "" && groups.length === 0 && attention.length === 0, (el) =>
      el.child(div().px(CARD_INSET_X).text_size(TEXT()).text_color(t.muted).child("No issues in this project yet.")),
    )
    .when(issues.length > 0, (el) => el.child(issuesToolbar(t, openIssueCount(issues), ui)))
    .when(ui.issuesView === "board" && issues.length > 0, (el) =>
      el.child(issuesBoard(t, issueBoard(issues), group, ui)),
    )
    .when(ui.issuesView === "list", (el) => el.children(groups.map((g) => issueSection(t, g, group, ui))))
}
