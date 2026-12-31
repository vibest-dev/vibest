import { ago } from "@vibest/state/automations"
import { PULL_LABELS } from "@vibest/state/github-pull"
import {
  boardColumns,
  type FoundIn,
  type IssueFound,
  type IssueGroup,
  issueParts,
  type IssuePull,
  issueResults,
  type IssueRow,
  type IssueText,
  openGroupIndex,
  pullStateOf,
} from "@vibest/state/issues"
import { ISSUES_NOT_LOADED, type ProjectBundle } from "@vibest/state/panel-data"
import type { FileIssue } from "@vibest/state/panel-file"
import { isClosedIssue, issueLabel, waitsForYou } from "@vibest/state/project-focus"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import { relativeTime, sessionKey, shownStatus, STATUS_LABEL, type VibestSession } from "@vibest/state/vibest-model"
import { h_flex, Input, v_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"
import { openOverlay } from "herdr"

import { besideLayout, isNarrowList, type PageEdge } from "../../shared/beside.ts"
import { actionPill, chevron, countedLabel, emptyState, iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { icon, iconButton, INLINE_ICON, inlineIconButton } from "../../shared/icon-button.ts"
import type { ActionIcon } from "../../shared/icons.ts"
import { PULL_ICONS } from "../../shared/panel-icons.ts"
import { listBackPanel, showPanelPull, toggleListPanel } from "../../shared/panel-tabs.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META } from "../../shared/text-size.ts"
import { agentStatusColor, pullToneColor, type Theme, warningIconColor } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_RADIUS,
  CARD_ROW_HEIGHT,
  CARD_STACK_GAP,
  CONTROL_INSET_X,
  DIALOG_SMALL_WIDTH,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PANEL_INSET,
  RADIUS,
  raisedSurface,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { issueMenu, issueStatus, startAgent, statusFilter } from "./issue-menu.ts"
import { issuePageView } from "./issue-page.ts"
import { noProject, statusIcon } from "./panel-parts.ts"

const WIDE = 4
const COLUMN_MAX = 400
const AGE_WIDTH = 28

const FOUND_ICONS: Record<FoundIn, ActionIcon> = {
  file: "file-text",
  pull: "pull-request",
  agent: "layers",
}

const highlighted = (t: Theme, text: IssueText, isCurrent: boolean, wrap = false): Element => {
  if (!text.matches.length) {
    return wrap ? div().w_full().whitespace_normal().child(text.value) : div().min_w(0).truncate().child(text.value)
  }

  const parts: Element[] = []
  let from = 0

  for (const { start, end } of text.matches) {
    if (start > from) parts.push(div().flex_initial().min_w(0).child(text.value.slice(from, start)))
    parts.push(
      div()
        .flex_none()
        .bg(isCurrent ? t.accent : t.selection)
        .when(isCurrent, (el) => el.text_color(t.accent_foreground))
        .child(text.value.slice(start, end)),
    )
    from = end
  }

  if (from < text.value.length) parts.push(div().flex_initial().min_w(0).child(text.value.slice(from)))

  return h_flex()
    .min_w(0)
    .when(wrap, (el) => el.w_full().flex_wrap())
    .when(!wrap, (el) => el.overflow_hidden())
    .children(parts)
}

const changedAgo = (updatedAt: number, now: number): string => {
  const words = ago(updatedAt, now)

  return words === "now" ? "just now" : words
}

const agentLine = (t: Theme, issueId: string, s: VibestSession): Element => {
  const status = shownStatus(s)
  const waits = waitsForYou(status)
  const tone = agentStatusColor(t, status)
  const word = waits ? STATUS_LABEL[status] : null
  const title = s.session.title || s.session.sessionId

  const mark = div()
    .size(6)
    .rounded_full()
    .flex_none()
    .bg(waits ? warningIconColor() : tone)

  const base =
    s.address !== null
      ? button(`issue-agent-${issueId}-${sessionKey(s.session)}`, title)
          .cursor_pointer()
          .hover((el) => el.text_color(t.foreground))
          .on_click((_e, cx) => {
            cx.stop_propagation()
            peekSession(s)
          })
      : h_flex().id(`issue-agent-${issueId}-${sessionKey(s.session)}`)

  return base
    .h(BODY_LINE_PX)
    .max_w_full()
    .min_w(0)
    .items_center()
    .gap(INLINE_GAP_TIGHT)
    .text_size(META)
    .text_color(t.muted)
    .tooltip(`${title} · ${STATUS_LABEL[status] ?? "Idle"}`)
    .child(mark)
    .child(div().flex_initial().min_w(0).truncate().child(title))
    .when(word !== null, (el) => el.child(div().flex_none().text_color(tone).child(word!)))
}

const pullLink = (t: Theme, issueId: string, pull: IssuePull, ui: InspectorUi): Element => {
  const state = pullStateOf(pull)
  const iconName = state ? PULL_ICONS[state] : "pull-request"
  const tone = state ? pullToneColor(t, state) : t.muted
  const label = state ? `#${pull.number} ${PULL_LABELS[state]}` : `#${pull.number}`
  const title = pull.known?.title ?? pull.url

  return button(`issue-pull-${issueId}`, label)
    .h(BODY_LINE_PX)
    .items_center()
    .gap(INLINE_GAP_TIGHT)
    .text_size(META)
    .text_color(t.muted)
    .cursor_pointer()
    .hover((el) => el.text_color(t.foreground))
    .tooltip(title)
    .on_click((_e, cx) => {
      cx.stop_propagation()

      if (ui.issues.pullMachine !== undefined) showPanelPull(pull.url, ui.issues.pullMachine)
      else cx.open_url(pull.url)
    })
    .child(svg(icon(iconName)).size(INLINE_ICON).flex_none().text_color(tone))
    .child(label)
}

const factsRow = (t: Theme, row: IssueRow, ui: InspectorUi): Element | null => {
  const fact = (words: string): Element => div().flex_none().text_size(META).text_color(t.muted).child(words)

  const countWord = (count: number, one: string): Element | null =>
    count === 0 ? null : fact(count === 1 ? `1 ${one}` : `${count} ${one}s`)

  const items: Element[] = []
  const files = countWord(row.files, "file")
  const links = countWord(row.links, "link")

  if (files !== null) items.push(files)

  if (links !== null) items.push(links)

  if (row.pull !== null) {
    items.push(
      h_flex()
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .child(pullLink(t, row.issue.issueId, row.pull, ui))
        .when(row.morePulls > 0, (el) => el.child(fact(`+${row.morePulls}`))),
    )
  }

  if (items.length === 0) return null

  return h_flex().min_h(BODY_LINE_PX).flex_wrap().gap_x(12).gap_y(2).items_center().children(items)
}

const foundLine = (t: Theme, found: IssueFound, isCurrent: boolean): Element =>
  h_flex()
    .id("issue-found")
    .w_full()
    .py(2)
    .gap(INLINE_GAP_TIGHT)
    .items_start()
    .text_size(META)
    .text_color(t.muted)
    .child(svg(icon(FOUND_ICONS[found.place])).size(INLINE_ICON).flex_none().text_color(t.muted))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(highlighted(t, found.text, isCurrent, true)),
    )
    .when(found.more > 0, (el) => el.child(div().flex_none().child(`+${found.more}`)))

const startHoverButton = (t: Theme, row: IssueRow, ui: InspectorUi, board: boolean): Element => {
  const { issue } = row
  const inset = board ? CARD_STACK_GAP : 2

  return div()
    .absolute()
    .bottom(inset)
    .right(inset)
    .rounded(CARD_RADIUS)
    .bg(t.surface)
    .child(
      actionPill(
        t,
        `issue-start-${issue.issueId}`,
        `Start an agent on I-${issue.number}`,
        h_flex()
          .items_center()
          .gap(INLINE_GAP_TIGHT)
          .child(svg(icon("plus")).size(INLINE_ICON).flex_none())
          .child("Start an agent"),
        false,
        false,
        () => startAgent(ui.issues, issue),
      ),
    )
}

const issueCard = (
  t: Theme,
  row: IssueRow,
  ui: InspectorUi,
  board: boolean,
  withAge: boolean,
  currentIssueId: string | null,
  selectedIssueId: string | null,
): Element => {
  const { issue, number, title, found, wantsAgent } = row
  const state = ui.issues
  const closed = isClosedIssue(issue.status)
  const editing = state.editing?.issueId === issue.issueId && !state.editingOnPage
  const isCurrent = currentIssueId === issue.issueId
  const selected = selectedIssueId === issue.issueId
  const hovered = state.hoveredIssueId === issue.issueId
  const issueName = `I-${issue.number}`
  const name = controlName(issueName, issue.title)
  const age = relativeTime(issue.updatedAt, ui.now)
  const about = `I-${issue.number} · ${issue.title} · changed ${changedAgo(issue.updatedAt, ui.now)}`

  const titleEl = editing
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
    : div()
        .w_full()
        .text_size(BODY)
        .line_height(BODY_LINE)
        .text_color(closed ? t.muted : t.foreground)
        .max_h(BODY_LINE_PX * 3)
        .overflow_hidden()
        .child(highlighted(t, title, isCurrent, true))

  const numberEl = div()
    .flex_none()
    .text_size(META)
    .text_color(t.muted)
    .child(highlighted(t, number, isCurrent))

  const ageEl = div().flex_none().text_size(META).text_color(t.muted).child(age)

  const agents = [
    ...row.agents.map((s) => agentLine(t, issue.issueId, s)),
    ...(row.moreAgents > 0
      ? [div().flex_none().text_size(META).text_color(t.muted).child(`${row.moreAgents} more`)]
      : []),
  ]

  const facts = factsRow(t, row, ui)
  const id = `issue-${issue.issueId}`

  const base = editing
    ? v_flex().id(id).role("group")
    : button(id, name)
        .selected(selected)
        .cursor_pointer()
        .on_click((event, cx) => {
          ui.openListIssue(issue, event.click_count === 2)
          cx.notify()
        })

  const showStart = wantsAgent && !editing && !state.away && hovered

  const drawn = board
    ? raisedSurface(t, base.flex_col().items_stretch())
        .relative()
        .w_full()
        .min_w(0)
        .flex_none()
        .rounded(MENU_ITEM_RADIUS)
        .p(CARD_INSET_X)
        .gap(2)
        .when(selected || isCurrent, (el) => el.bg(t.selected))
        .hover((el) => el.bg(selected || isCurrent ? t.selected : t.hover))
        .child(
          h_flex()
            .w_full()
            .h(BODY_LINE_PX)
            .items_center()
            .gap(INLINE_GAP)
            .child(issueStatus(t, state, issue))
            .child(numberEl)
            .child(div().flex_1())
            .child(ageEl),
        )
        .child(titleEl)
        .children(agents)
        .when(facts !== null, (el) => el.child(facts!))
        .when(found !== null, (el) => el.child(foundLine(t, found!, isCurrent)))
    : base
        .flex_row()
        .items_start()
        .relative()
        .w_full()
        .min_w(0)
        .flex_none()
        .px(CONTROL_INSET_X)
        .py(CARD_STACK_GAP)
        .gap(INLINE_GAP)
        .rounded(RADIUS)
        .when(selected || isCurrent, (el) => el.bg(t.selected))
        .hover((el) => el.bg(selected || isCurrent ? t.selected : t.hover))
        .child(issueStatus(t, state, issue))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(titleEl)
            .when(agents.length > 0 || facts !== null, (el) =>
              el.child(
                h_flex()
                  .w_full()
                  .flex_wrap()
                  .gap_x(12)
                  .gap_y(2)
                  .items_center()
                  .children(agents)
                  .when(facts !== null, (rowEl) => rowEl.child(facts!)),
              ),
            )
            .when(found !== null, (el) => el.child(foundLine(t, found!, isCurrent))),
        )
        .child(
          h_flex()
            .flex_none()
            .h(BODY_LINE_PX)
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .child(numberEl)
            .when(withAge, (el) => el.child(div().w(AGE_WIDTH).text_right().child(ageEl))),
        )

  const interactive = drawn
    .tooltip(about)
    .on_hover((over, cx) => {
      if (wantsAgent) state.setHovered(over ? issue.issueId : hovered ? null : state.hoveredIssueId, cx)
    })
    .when(showStart, (el) => el.child(startHoverButton(t, row, ui, board)))

  return issueMenu(t, state, issue, interactive)
}

const heading = (t: Theme, g: IssueGroup, ui: InspectorUi, board: boolean): Element =>
  button("issues-" + g.key, board ? "Put this column away" : "Toggle", issueLabel(g.status))
    .w_full()
    .flex_none()
    .h(HEADING_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(board ? MENU_ITEM_RADIUS : RADIUS)
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .when(board, (el) => el.tooltip("Put this column away"))
    .on_click((_, cx) => ui.toggleGroup(g.key, cx))
    .when(!board, (el) => el.child(iconPlace(chevron(!g.folded).text_color(t.muted))))
    .child(iconPlace(statusIcon(t, g.status, INLINE_ICON)))
    .child(countedLabel(t, issueLabel(g.status), String(g.count)))
    .when(board, (el) =>
      el.child(div().flex_1()).child(svg(icon("eye")).size(INLINE_ICON).flex_none().text_color(t.muted)),
    )

const awayCounter = (
  t: Theme,
  g: IssueGroup,
  groups: readonly IssueGroup[],
  ui: InspectorUi,
  columns: number,
): Element => {
  const label = issueLabel(g.status)

  return button(`issues-${g.key}`, `${label} ${g.count}`)
    .flex_none()
    .h(ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .tooltip("Show this column")
    .text_color(t.muted)
    .hover((el) => el.bg(t.hover).text_color(t.foreground))
    .on_click((_, cx) => {
      if (g.folded) ui.toggleGroup(g.key, cx)

      const nextGroups = g.folded
        ? groups.map((each) => (each.key === g.key ? { ...each, folded: false } : each))
        : groups

      const at = openGroupIndex(nextGroups, g.status)

      if (at !== null) ui.issues.bring(at, columns, cx)
    })
    .child(statusIcon(t, g.status, INLINE_ICON))
    .child(div().text_size(META).font_medium().child(label))
    .child(div().text_size(META).text_color(t.muted).child(String(g.count)))
}

const groupRows = (
  t: Theme,
  g: IssueGroup,
  ui: InspectorUi,
  board: boolean,
  withAge: boolean,
  currentIssueId: string | null,
  selectedIssueId: string | null,
): Element[] => {
  const rows = g.rows.map((r) => issueCard(t, r, ui, board, withAge, currentIssueId, selectedIssueId))

  if (!g.folded && g.rows.length < g.count) {
    rows.push(
      h_flex()
        .px(CONTROL_INSET_X)
        .py(CARD_STACK_GAP)
        .child(
          actionPill(t, `issues-more-${g.status}`, "Show more", "Show more", false, false, (cx) =>
            ui.issues.showMore(g.status, cx),
          ),
        ),
    )
  }

  return rows
}

const list = (
  t: Theme,
  groups: readonly IssueGroup[],
  ui: InspectorUi,
  withAge: boolean,
  currentIssueId: string | null,
  selectedIssueId: string | null,
  active?: string,
): Element => {
  const rows: Element[] = []
  let revealAt: number | null = null

  groups.forEach((g, groupIndex) => {
    const title = heading(t, g, ui, false)

    rows.push(groupIndex > 0 ? title.mt(SECTION_GAP - 2) : title)

    if (g.folded) return

    for (const r of g.rows) {
      if (active !== undefined && r.issue.issueId === active) revealAt = rows.length

      rows.push(issueCard(t, r, ui, false, withAge, currentIssueId, selectedIssueId))
    }

    if (g.rows.length < g.count) {
      rows.push(
        h_flex()
          .px(CONTROL_INSET_X)
          .py(CARD_STACK_GAP)
          .child(
            actionPill(t, `issues-more-${g.status}`, "Show more", "Show more", false, false, (cx) =>
              ui.issues.showMore(g.status, cx),
            ),
          ),
      )
    }
  })

  if (revealAt !== null) ui.issues.scroll.scroll_to_item(revealAt)

  return v_flex()
    .id("issues-list")
    .role("list")
    .flex_1()
    .min_h(0)
    .gap(2)
    .pb(SECTION_GAP)
    .overflow_y_scrollbar()
    .track_scroll(ui.issues.scroll)
    .children(rows)
}

const board = (
  t: Theme,
  visible: readonly IssueGroup[],
  ui: InspectorUi,
  currentIssueId: string | null,
  active?: string,
): Element =>
  h_flex()
    .id("issues-board")
    .role("group")
    .w_full()
    .flex_1()
    .min_h(0)
    .min_w(0)
    .gap(SECTION_GAP)
    .items_start()
    .children(
      visible.map((g) => {
        const scroll = ui.issues.columns.get(g.status)!
        const at = active === undefined ? -1 : g.rows.findIndex((r) => r.issue.issueId === active)

        if (at >= 0) scroll.scroll_to_item(at)

        return v_flex()
          .id(`issues-open-${g.status}`)
          .flex_1()
          .flex_basis(0)
          .min_w(0)
          .max_w(COLUMN_MAX)
          .max_h_full()
          .p(CARD_STACK_GAP)
          .gap(CARD_STACK_GAP)
          .rounded(CARD_RADIUS)
          .bg(t.hover)
          .child(heading(t, g, ui, true))
          .child(
            v_flex()
              .id(`issues-cards-${g.status}`)
              .w_full()
              .min_h(0)
              .gap(CARD_STACK_GAP)
              .overflow_y_scrollbar()
              .track_scroll(scroll)
              .children(groupRows(t, g, ui, true, true, currentIssueId, null)),
          )
      }),
    )

const newIssue = ({ issues: { projectId, environmentId } }: InspectorUi): void => {
  openOverlay({
    mod: "vibest-new-issue",
    kind: "dialog",
    width: DIALOG_SMALL_WIDTH,
    props: { projectId, environmentId },
  })
}

const toolbar = (
  t: Theme,
  ui: InspectorUi,
  columns: number,
  isBoard: boolean,
  allowBoardToggle: boolean,
  awayBeside: Element | null,
): Element => {
  const state = ui.issues

  return h_flex()
    .id("issues-toolbar")
    .flex_none()
    .w_full()
    .h(CARD_ROW_HEIGHT)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .child(
          h_flex()
            .flex_1()
            .max_w(320)
            .min_w(0)
            .h(32)
            .px(12)
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .rounded(CARD_RADIUS)
            .border_1()
            .border_color(t.input)
            .bg(t.background)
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
                .child(
                  readable("match-count", state.count ? `${state.match + 1} of ${state.count}` : "0 of 0").flex_none(),
                )
                .child(
                  inlineIconButton(t, "issues-clear", "x", "Clear issue search", (cx) => {
                    state.search.set_value("")
                    state.search.focus()
                    cx.notify()
                  }),
                ),
            ),
        )
        .when(awayBeside !== null, (el) => el.child(awayBeside!)),
    )
    .child(statusFilter(t, state))
    .when(allowBoardToggle, (el) =>
      el.child(
        iconButton(
          t,
          "issues-view",
          isBoard ? "view-list" : "view-board",
          isBoard ? "Show issue list" : "Show issue board",
          (cx) => ui.toggleIssuesView(columns, cx),
        ).tooltip(isBoard ? "Show issue list" : "Show issue board"),
      ),
    )
    .child(iconButton(t, "issues-new", "plus", "New issue", () => newIssue(ui)).tooltip("New issue"))
}

export const issueDetailBody = (
  t: Theme,
  ref: FileIssue,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
  edge: PageEdge | null,
): Element => {
  const issue = bundle?.issues.find((each) => each.issueId === ref.issueId) ?? null
  const state = ui.issues

  const parts = issue
    ? issueParts(issue, {
        live: state.details.live,
        past: state.details.past,
        headings: state.details.headings,
        pulls: ui.ready.knownPulls,
      })
    : { agents: [], ended: [], files: [], pulls: [], links: [] }

  return issuePageView(t, {
    ref,
    issue,
    loading: bundle?.loading ?? true,
    loadFailed: bundle?.loadFailed ?? false,
    state,
    parts,
    edge,
    endedOpen: state.endedOpen.has(ref.issueId),
    pullMachine: state.pullMachine,
    now: ui.now,
    toggleEnded: (cx) => {
      if (!state.endedOpen.delete(ref.issueId)) state.endedOpen.add(ref.issueId)
      cx.notify()
    },
    openArtifact: ui.openArtifact,
  })
}

const issuesListPane = (
  t: Theme,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
  forcedList: boolean,
  selectedIssueId: string | null,
): Element => {
  const state = ui.issues
  const issues = bundle?.issues ?? []
  const columns = forcedList ? 1 : ui.issueColumns
  const filter = forcedList ? { ...ui.issueFilter, view: "list" as const } : ui.issueFilter
  const isBoard = !forcedList && filter.view === "board"

  const links = {
    live: state.details.live,
    past: state.details.past,
    headings: state.details.headings,
    pulls: ui.ready.knownPulls,
  }

  const { groups, hits } = issueResults(issues, links, filter)

  state.count = hits.length

  if (state.match >= state.count) state.match = 0
  const currentIssueId = hits[state.match]?.issueId ?? null
  const active = state.reveal ? (state.marked ?? currentIssueId ?? undefined) : undefined

  if (state.reveal && isBoard && currentIssueId !== null) {
    const matchIssue = hits[state.match]

    if (matchIssue !== undefined) {
      const at = openGroupIndex(groups, matchIssue.status)

      if (at !== null) state.first = Math.min(at, Math.max(Math.max(0, at + 1 - Math.max(1, columns)), state.first))
    }
  }

  state.reveal = false

  const body = v_flex()
    .flex_1()
    .min_h(0)
    .size_full()
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .gap(CARD_STACK_GAP)
    .text_size(BODY)
    .text_color(t.muted)
    .when(!!bundle?.loadFailed, (el) => el.child(readable("load-error", ISSUES_NOT_LOADED).text_size(BODY)))

  if (!issues.length) {
    if (bundle?.loadFailed) return body

    if (!bundle?.loadedAt) return body.child(readable("loading", "Loading issues…"))

    return body.child(
      emptyState(
        t,
        "issues-empty",
        "Nothing to track yet",
        "Ask your agent to create an issue and track its progress here.",
        actionPill(t, "issues-new", "New issue", "New issue", true, false, () => newIssue(ui)),
      ),
    )
  }

  const slice = isBoard ? boardColumns(groups, state.first, columns) : { visible: [], away: [] }

  const awayBar =
    slice.away.length > 0
      ? h_flex()
          .id("issues-away")
          .accessibility_label("Columns out of sight")
          .flex_wrap()
          .gap(INLINE_GAP_TIGHT)
          .children(slice.away.map((g) => awayCounter(t, g, groups, ui, columns)))
      : null

  const awayBeside = columns >= WIDE ? awayBar : null
  const awayBelow = columns < WIDE ? awayBar : null

  body.child(toolbar(t, ui, columns, isBoard, !forcedList && columns > 1, awayBeside))

  if (awayBelow !== null) body.child(awayBelow)

  if (groups.length === 0) return body.child(readable("no-hits", "No matching issues").px(CONTROL_INSET_X))

  return body.child(
    isBoard
      ? board(t, slice.visible, ui, currentIssueId, active)
      : list(t, groups, ui, columns > 1, currentIssueId, selectedIssueId, active),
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

  const openRef = ui.openIssue

  if (openRef === null) return issuesListPane(t, bundle, ui, false, null)

  if (isNarrowList(ui.width)) {
    return issueDetailBody(t, openRef, bundle, ui, {
      kind: "back",
      onBack: (cx) => {
        listBackPanel("issues")
        cx.notify()
      },
    })
  }

  const shown = ui.issuesListShown

  const detail = issueDetailBody(t, openRef, bundle, ui, {
    kind: "toggle",
    shown,
    onToggle: (cx) => {
      toggleListPanel("issues")
      cx.notify()
    },
  })

  const side = shown ? issuesListPane(t, bundle, ui, true, openRef.issueId) : null

  return besideLayout("issues-beside", detail, side, ui.width, ui.issues.listWidth, (width, cx) => {
    ui.issues.listWidth = width
    cx.notify()
  })
}
