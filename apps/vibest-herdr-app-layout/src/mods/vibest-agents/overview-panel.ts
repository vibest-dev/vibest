import { branchLabel, changesLabel, shortFolder, syncLabel } from "@vibest/state/branch"
import { focusCardTarget, ISSUES_NOT_LOADED, overviewUnknown, type ProjectBundle } from "@vibest/state/panel-data"
import {
  agentCards,
  failureLine,
  type FocusItem,
  focusOf,
  openIssueCount,
  projectRows,
  workingAmong,
} from "@vibest/state/project-focus"
import {
  fullName,
  groupAgents,
  hasRepositories,
  type ProjectGroup,
  type ProjectMember,
} from "@vibest/state/project-groups"
import { hcMachine, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Color, div, type Element, svg } from "gpui-kit"

import { card, sectionLabel } from "../../shared/card.ts"
import { controlName, sessionName } from "../../shared/control-name.ts"
import { button, readable, readableLine } from "../../shared/controls.ts"
import { harnessTitle, harnessVisual } from "../../shared/harness-visual.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { showPanelIssue, showPanelTab } from "../../shared/panel-tabs.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_STACK_GAP,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS_SMALL,
  raisedSurface,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import type { WorkContextState } from "./context.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { paneText } from "./panel-parts.ts"

const focusCard = (t: Theme, item: FocusItem): Element => {
  const agent = item.session

  const title =
    item.kind === "session" && agent && failureLine(agent) === null
      ? harnessTitle(agent.session.title, harnessVisual(agent.session.harness, []))
      : item.title

  const target = item.kind === "issue" ? "issues" : focusCardTarget(item)

  const open =
    target === null
      ? null
      : () => {
          if (target === "issues") showPanelIssue(item.id)
          else peekSession(target)
        }

  const name =
    item.session && item.kind !== "issue" ? controlName("Open session", sessionName(item.session.session)) : item.title

  return card(t, `focus-${item.id}`, name, open)
    .gap(CARD_PART_GAP)
    .child(
      (open === null || item.kind === "session" ? readable("title", title) : div().child(title))
        .text_size(BODY)
        .font_medium(),
    )
    .when(item.detail !== "", (el) =>
      el.child(
        div()
          .id(`focus-detail-${item.id}`)
          .truncate()
          .text_size(META)
          .text_color(t.muted)
          .tooltip(item.detail)
          .child(item.detail),
      ),
    )
}

const focusSection = (t: Theme, title: string, color: Color, items: readonly FocusItem[]): Element =>
  v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(sectionLabel(title, color))
    .children(items.map((item) => focusCard(t, item)))

const jump = (t: Theme, tab: "agents" | "issues", label: string): Element =>
  button(`overview-${tab}`, "Show", label)
    .h(ROW_HEIGHT)
    .items_center()
    .text_size(BODY)
    .text_color(t.muted)
    .hover((el) => el.text_color(t.foreground))
    .cursor_pointer()
    .on_click(() => showPanelTab(tab))
    .child(label)

const elsewhere = (t: Theme, working: number, openIssues: number): Element =>
  h_flex()
    .flex_none()
    .px(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .when(working > 0, (el) => el.child(jump(t, "agents", `${working} working`)))
    .when(working > 0 && openIssues > 0, (el) => el.child(div().text_size(BODY).text_color(t.muted).child("·")))
    .when(openIssues > 0, (el) =>
      el.child(jump(t, "issues", openIssues === 1 ? "1 open issue" : `${openIssues} open issues`)),
    )

const DETAIL_ROW = 28

const detailRow = (
  t: Theme,
  id: string,
  glyph: Element,
  value: string,
  detail: Element,
  open: (() => void) | null,
  tip: string | null = null,
): Element => {
  const row =
    open === null
      ? h_flex().id(`context-${id}`)
      : button(`context-${id}`, "Show", value)
          .cursor_pointer()
          .hover((el) => el.bg(t.hover))
          .on_click(open)

  return row
    .flex_none()
    .h(DETAIL_ROW)
    .px(CARD_INSET_X - CARD_PART_GAP)
    .rounded(RADIUS_SMALL)
    .gap(INLINE_GAP)
    .items_center()
    .child(glyph)
    .child(
      readableLine(`context-${id}-value`, value)
        .flex_1()
        .text_size(BODY)
        .text_color(t.foreground)
        .when(tip !== null, (el) => el.tooltip(tip!)),
    )
    .child(detail)
}

const detailIcon = (t: Theme, iconName: string): Element =>
  svg(icon(iconName)).size(INLINE_ICON).flex_none().text_color(t.dim)

const dimText = (t: Theme, text: string): Element => div().flex_none().text_size(META).text_color(t.muted).child(text)

const lineCounts = (t: Theme, add: number, del: number): Element =>
  h_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .text_size(META)
    .when(add > 0, (el) => el.child(div().text_color(t.ansi2).child(`+${add}`)))
    .when(del > 0, (el) => el.child(div().text_color(t.ansi1).child(`−${del}`)))

const contextSection = (
  t: Theme,
  group: ProjectGroup | undefined,
  tile: Element | null,
  member: ProjectMember,
  work: WorkContextState,
  state: VibestState,
): Element => {
  const root = member.project.project.directory
  const directory = work.where?.directory ?? root
  const folder = shortFolder(directory, root)
  const c = work.context
  const environment = state.environments.find((each) => each.environmentId === member.environmentId)
  const comingBack = environment?.here === undefined || hcMachine(environment) !== undefined
  const unavailable = isDisconnected(state, member.environmentId) || (member.machine === undefined && !comingBack)
  const pending = unavailable ? "Folder unavailable" : work.failed ? "Not a git checkout" : "Loading…"

  return raisedSurface(t, v_flex().id("overview-context").flex_none().p(CARD_PART_GAP))
    .when(group !== undefined && tile !== null, (el) =>
      el.child(detailRow(t, "project", tile!, fullName(group!), dimText(t, ""), null)),
    )
    .child(
      detailRow(
        t,
        "machine",
        detailIcon(t, member.machine === null ? "monitor" : "server"),
        member.label ?? "This computer",
        dimText(t, ""),
        null,
      ),
    )
    .when(group === undefined || folder !== group.label, (el) =>
      el.child(
        detailRow(
          t,
          "folder",
          detailIcon(t, "folder"),
          folder,
          dimText(t, directory === root ? "" : "worktree"),
          null,
          directory,
        ),
      ),
    )
    .when(hasRepositories(member), (el) =>
      el.child(
        detailRow(
          t,
          "branch",
          detailIcon(t, "git-branch"),
          c ? branchLabel(c) : pending,
          dimText(t, c ? syncLabel(c) : ""),
          null,
          c ? branchLabel(c) : null,
        ),
      ),
    )
    .when(c !== null, (el) =>
      el.child(
        detailRow(t, "changes", detailIcon(t, "git-compare"), changesLabel(c!), lineCounts(t, c!.add, c!.del), () =>
          showPanelTab("changes"),
        ),
      ),
    )
}

export const overviewBody = (
  t: Theme,
  shown: Selected | null,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  const unknown = overviewUnknown(member, bundle)

  if (unknown !== "") return paneText(t, unknown)

  const group = shown?.group
  const issues = bundle?.issues ?? []
  const cards = agentCards(projectRows(group), issues)
  const focus = focusOf(cards, issues, ui.attention)
  const working = group ? workingAmong(focus, groupAgents(group, shown!.top)) : 0
  const openIssues = openIssueCount(issues)

  const children: Element[] = []

  if (member !== null) children.push(contextSection(t, group, ui.projectTile, member, ui.work, state))

  if (bundle?.loadFailed) children.push(readable("load-error", ISSUES_NOT_LOADED).text_size(BODY).text_color(t.muted))

  if (focus.toReview.length > 0) children.push(focusSection(t, "Ready to review", t.done, focus.toReview))

  if (working > 0 || openIssues > 0) children.push(elsewhere(t, working, openIssues))

  const base = children.length
  const rendered = ui.overviewAttention.render(t, state, ui.groups, group, now, ui.overviewVisible)

  for (const el of rendered.elements) children.push(el)

  const headingIndex = rendered.headingOffset === null ? null : base + rendered.headingOffset
  const cardIndexes = new Map<string, number>()

  for (const [key, offset] of rendered.cardOffsets) cardIndexes.set(key, base + offset)

  const scrollTarget = ui.overviewAttention.selection.takeScrollIndex(headingIndex, cardIndexes, (key) =>
    ui.overviewAttention.isFormLoading(key),
  )

  if (scrollTarget !== null) ui.overviewScroll.scroll_to_item(scrollTarget)

  return v_flex()
    .id("overview")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(SECTION_GAP)
    .overflow_y_scrollbar()
    .track_scroll(ui.overviewScroll)
    .children(children)
}
