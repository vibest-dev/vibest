import { branchLabel, changesLabel, shortFolder, syncLabel } from "@vibest/state/branch"
import { ISSUES_NOT_LOADED, overviewUnknown, type ProjectBundle } from "@vibest/state/panel-data"
import { openIssueCount, workingAgentCount } from "@vibest/state/project-focus"
import {
  fullName,
  groupAgents,
  hasRepositories,
  type ProjectGroup,
  type ProjectMember,
} from "@vibest/state/project-groups"
import { hcMachine, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { button, readable, readableLine } from "../../shared/controls.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { showPanelChanges, showPanelTab } from "../../shared/panel-tabs.ts"
import type { Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PANEL_INSET,
  raisedSurface,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import type { WorkContextState } from "./context.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { paneText } from "./panel-parts.ts"
import { readySection } from "./ready-panel.ts"

const jump = (t: Theme, tab: "agents" | "issues", label: string): Element =>
  button(`overview-${tab}`, "Show", label)
    .h(HEADING_HEIGHT)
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
    .rounded(MENU_ITEM_RADIUS)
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
  svg(icon(iconName)).size(INLINE_ICON).flex_none().text_color(t.muted)

const dimText = (t: Theme, text: string): Element => div().flex_none().text_size(META).text_color(t.muted).child(text)

const lineCounts = (t: Theme, add: number, del: number): Element =>
  h_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .text_size(META)
    .when(add > 0, (el) => el.child(div().text_color(t.done).child(`+${add}`)))
    .when(del > 0, (el) => el.child(div().text_color(destructiveColor(t)).child(`−${del}`)))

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
          showPanelChanges(),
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
  const working = group ? workingAgentCount(groupAgents(group, shown!.top), ui.attention) : 0
  const openIssues = openIssueCount(issues)

  const children: Element[] = []

  const addSection = (el: Element): void => {
    children.push(children.length === 0 ? el : el.mt(SECTION_GAP))
  }

  if (member !== null) addSection(contextSection(t, group, ui.projectTile, member, ui.work, state))

  if (bundle?.loadFailed) addSection(readable("load-error", ISSUES_NOT_LOADED).text_size(BODY).text_color(t.muted))

  const ready = readySection(t, ui.ready)

  if (ready !== null) addSection(ready)

  if (working > 0 || openIssues > 0) addSection(elsewhere(t, working, openIssues))

  const base = children.length

  const rendered = ui.overviewAttention.renderOverview(t, state, ui.groups, group, now, ui.overviewVisible, {
    panelKey: ui.panelKey || undefined,
    width: ui.width,
    folder: bundle?.info ?? null,
    folderMemberKey: bundle?.memberKey ?? null,
    issues,
    pulls: ui.ready.knownPulls,
  })

  rendered.elements.forEach((el, index) => {
    if (index === 0) addSection(el)
    else children.push(el.mt(2))
  })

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
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .overflow_y_scrollbar()
    .track_scroll(ui.overviewScroll)
    .children(children)
}
