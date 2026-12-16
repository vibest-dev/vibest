import { h_flex, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { card, chevron } from "../../shared/card.ts"
import { sessionName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { iconButton } from "../../shared/icon-button.ts"
import type { ProjectMember, ProjectGroup } from "../../shared/project-groups.ts"
import { peekSession, relativeTime } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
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
import { sessionKey } from "../../shared/vibest-model.ts"
import type { VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import type { InspectorUi } from "./inspector-types.ts"
import {
  artifactRelPath,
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
import { chipButton, noProject, statusIcon } from "./panel-parts.ts"

const COLUMN_MIN_HEIGHT = 120

const issueCard = (t: Theme, issue: VibestIssue, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const hasLinks = issue.sessions.length > 0 || issue.artifacts.length > 0
  const closed = isClosedIssue(issue.status)

  const chips = issue.sessions.map((ref) => {
    const { label, session } = sessionChipInfo(ref, group?.sessions ?? [])
    const place = group?.members.find((m) => m.environmentId === ref.environmentId)?.label
    const name = session ? sessionName(session.session, place) : "Session unavailable"

    return { label, session, name, key: sessionKey(ref) }
  })

  const opens = chips.find((info) => info.session?.address)?.session ?? null

  const id = `issue-${issue.issueId}`
  const title = `I-${issue.number} ${issue.title}`

  return card(t, id, title, opens ? () => peekSession(opens) : null)
    .gap(CARD_PART_GAP)
    .child(
      (opens ? div().child(issue.title) : readable("issue-title", issue.title, title))
        .text_size(BODY)
        .text_color(closed ? t.muted : t.foreground),
    )
    .child(
      div()
        .text_size(META)
        .text_color(t.muted)
        .child(`I-${issue.number} · ${relativeTime(issue.updatedAt, ui.now)}`),
    )
    .when(hasLinks, (el) =>
      el.child(
        h_flex()
          .gap(INLINE_GAP_TIGHT)
          .flex_wrap()
          .items_center()
          .children(
            chips.map((info) =>
              chipButton(
                t,
                `issue-ses-${issue.issueId}-${info.key}`,
                info.session?.address ? `Open session ${info.name} for I-${issue.number}` : info.name,
                info.label,
                "terminal",
                info.session?.address ? () => peekSession(info.session!) : null,
              ),
            ),
          )
          .children(
            issue.artifacts.map((ref) => {
              const rel = artifactRelPath(ref)

              return chipButton(
                t,
                `issue-art-${issue.issueId}-${ref}`,
                rel === null ? ref : `Open artifact ${rel} for I-${issue.number}`,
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
    .text_size(SECTION)
    .child(statusIcon(t, status))
    .child(div().font_semibold().text_color(t.foreground).child(issueLabel(status)))
    .when(count !== null, (el) => el.child(readable("count", String(count)).text_size(META).text_color(t.dim)))

const columnKey = (status: VibestIssueStatus): string => `column-${status}`

const boardColumn = (t: Theme, g: IssueGroup, group: ProjectGroup | undefined, ui: InspectorUi): Element =>
  v_flex()
    .flex_basis(COLUMN_WIDTH)
    .flex_grow(1)
    .min_w(0)
    .min_h(COLUMN_MIN_HEIGHT)
    .p(CARD_STACK_GAP)
    .gap(CARD_STACK_GAP)
    .rounded(RADIUS)
    .bg(t.hover)
    .child(
      button(`issues-column-${g.status}`, "Toggle", issueLabel(g.status))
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
  button(`issues-column-${g.status}`, "Toggle", issueLabel(g.status))
    .flex_none()
    .px(CONTROL_INSET_X)
    .h(HEADING_HEIGHT)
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

  return v_flex()
    .flex_none()
    .gap(SECTION_GAP)
    .when(folded.length > 0, (el) =>
      el.child(
        h_flex()
          .flex_wrap()
          .gap(CARD_STACK_GAP)
          .children(folded.map((g) => foldedColumn(t, g, ui))),
      ),
    )
    .child(
      h_flex()
        .id("issues-board")
        .gap(SECTION_GAP)
        .items_start()
        .flex_wrap()
        .children(unfolded.map((g) => boardColumn(t, g, group, ui))),
    )
}

const issueSection = (t: Theme, g: IssueGroup, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const open = isClosedIssue(g.status) === ui.flipped.has(g.status)

  return v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(
      button(`issues-${g.status}`, "Toggle", issueLabel(g.status))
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
    .child(readable("open-issues", `${open} open`).flex_1().text_size(META).text_color(t.dim))
    .child(
      iconButton(
        t,
        "issues-view",
        ui.issuesView === "board" ? "mods/vibest-agents/view-list.svg" : "mods/vibest-agents/view-board.svg",
        ui.issuesView === "board" ? "Show issue list" : "Show issue board",
        (cx) => ui.toggleIssuesView(cx),
      ),
    )

export const issuesBody = (
  t: Theme,
  group: ProjectGroup | undefined,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  if (!group || !member) return noProject(t)

  const issues = bundle?.issues ?? []
  const groups = groupIssues(issues)
  const loading = bundle ? bundle.loading && bundle.loadedAt === 0 : true

  return v_flex()
    .id("issues-list")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(SECTION_GAP)
    .overflow_y_scrollbar()
    .when(bundle?.loadFailed === true, (el) =>
      el.child(readable("issues-not-loaded", ISSUES_NOT_LOADED).text_size(META).text_color(t.dim)),
    )
    .when(loading, (el) => el.child(readable("issues-loading", "Loading issues…").text_size(BODY).text_color(t.dim)))
    .when(!loading && !bundle?.loadFailed && issues.length === 0, (el) =>
      el.child(readable("issues-empty", "No issues in this project yet.").text_size(BODY).text_color(t.muted)),
    )
    .when(issues.length > 0, (el) => el.child(issuesToolbar(t, openIssueCount(issues), ui)))
    .when(ui.issuesView === "board" && issues.length > 0, (el) =>
      el.child(issuesBoard(t, issueBoard(issues), group, ui)),
    )
    .when(ui.issuesView === "list", (el) => el.children(groups.map((g) => issueSection(t, g, group, ui))))
}
