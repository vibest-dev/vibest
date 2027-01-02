import { branchLabel, changesLabel, shortFolder, syncLabel } from "@vibest/state/branch"
import { ISSUES_NOT_LOADED, overviewUnknown, type ProjectBundle } from "@vibest/state/panel-data"
import { hasRepositories, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import {
  hcMachine,
  isBusy,
  isDisconnected,
  relativeTime,
  sessionKey,
  shownStatus,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { cardGroup, sectionLabel } from "../../shared/card.ts"
import { button, readable, readableLine } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import type { ActionIcon } from "../../shared/icons.ts"
import { showPanelChanges, showPanelTab } from "../../shared/panel-tabs.ts"
import { pullIcon } from "../../shared/pull-chrome.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PANEL_INSET,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { thingTile, TILE_SM } from "../../shared/tool-tile.ts"
import type { WorkContextState } from "./context.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { paneText } from "./panel-parts.ts"

const DETAIL_ROW = 28
const AGENTS = 5
const TIME_WIDTH = 32

const detailRow = (
  t: Theme,
  id: string,
  glyph: Element,
  value: string,
  detail: Element,
  open: ((cx: Context) => void) | null,
  tip: string | null = null,
): Element => {
  const row =
    open === null
      ? h_flex().id(`context-${id}`)
      : button(`context-${id}`, "Show", value)
          .cursor_pointer()
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => open(cx))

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

const detailIcon = (t: Theme, iconName: ActionIcon): Element =>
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
  const repository = work.where?.repository
  const pull = work.pull

  const rows = [
    detailRow(
      t,
      "machine",
      detailIcon(t, member.machine === null ? "monitor" : "server"),
      member.label ?? "This computer",
      dimText(t, ""),
      null,
    ),
  ]

  if (group === undefined || folder !== group.label)
    rows.push(
      detailRow(
        t,
        "folder",
        detailIcon(t, "folder"),
        folder,
        dimText(t, directory === root ? "" : "worktree"),
        null,
        directory,
      ),
    )

  if (hasRepositories(member))
    rows.push(
      detailRow(
        t,
        "branch",
        detailIcon(t, "git-branch"),
        c ? branchLabel(c) : pending,
        dimText(t, c ? syncLabel(c) : ""),
        null,
        c ? branchLabel(c) : null,
      ),
    )

  if (c !== null)
    rows.push(
      detailRow(t, "changes", detailIcon(t, "git-compare"), changesLabel(c), lineCounts(t, c.add, c.del), () =>
        showPanelChanges(),
      ),
    )

  if (repository)
    rows.push(
      detailRow(t, "repository", detailIcon(t, "github"), repository, detailIcon(t, "external-link"), (cx) =>
        cx.open_url(`https://github.com/${repository}`),
      ),
    )

  if (pull !== null)
    rows.push(
      detailRow(
        t,
        "pull",
        pullIcon(t, pull.state),
        `#${pull.number} ${pull.title}`,
        detailIcon(t, "chevron-right"),
        () => showPanelTab("prs"),
        pull.title,
      ),
    )

  return cardGroup(t, "overview-context", sectionLabel("Workspace", t.muted), rows)
}

const agentRow = (t: Theme, s: VibestSession, now: number, modelName: string): Element => {
  const id = `overview-agent-${sessionKey(s.session)}`
  const began = s.session.turnStartedAt

  return (s.address ? button(id, "Open agent", s.session.title).on_click(() => peekSession(s)) : h_flex().id(id))
    .flex_none()
    .h(DETAIL_ROW)
    .px(CARD_INSET_X - CARD_PART_GAP)
    .rounded(MENU_ITEM_RADIUS)
    .gap(INLINE_GAP)
    .items_center()
    .when(s.address !== null, (el) => el.cursor_pointer().hover((h) => h.bg(t.hover)))
    .child(thingTile(harnessVisual(s.session.harness, []).icon, TILE_SM))
    .child(readableLine(`${id}-title`, s.session.title).flex_1().text_size(BODY).text_color(t.foreground))
    .child(dimText(t, modelName))
    .child(
      h_flex()
        .flex_none()
        .min_w(TIME_WIDTH)
        .justify_end()
        .child(dimText(t, began == null ? "" : relativeTime(began, now))),
    )
}

const agentsSection = (t: Theme, group: ProjectGroup, ui: InspectorUi): Element | null => {
  const busy = group.sessions
    .filter((s) => !s.away && isBusy(shownStatus(s)))
    .sort((a, b) => (a.session.turnStartedAt ?? Infinity) - (b.session.turnStartedAt ?? Infinity))
    .filter((_, index) => index < AGENTS)

  if (busy.length === 0) return null

  const heading = button("overview-agents-title", "Show", "Agents")
    .w_full()
    .items_center()
    .rounded(MENU_ITEM_RADIUS)
    .cursor_pointer()
    .hover((el) => el.bg(t.hover))
    .on_click(() => showPanelTab("agents"))
    .child(sectionLabel("Agents", t.muted).flex_1())
    .child(detailIcon(t, "chevron-right").mr(CARD_INSET_X - CARD_PART_GAP))

  return cardGroup(
    t,
    "overview-agents",
    heading,
    busy.map((s) => agentRow(t, s, ui.now, ui.work.modelName(s.session, ui.cx))),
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

  const children: Element[] = []

  const addSection = (el: Element): void => {
    children.push(children.length === 0 ? el : el.mt(SECTION_GAP))
  }

  if (member !== null) addSection(contextSection(t, group, member, ui.work, state))

  if (bundle?.loadFailed) addSection(readable("load-error", ISSUES_NOT_LOADED).text_size(BODY).text_color(t.muted))

  const waiting = ui.attentionView.renderOverviewLanding(
    t,
    state,
    ui.groups,
    group,
    now,
    ui.overviewVisible,
    ui.panelKey,
  )

  if (waiting !== null) addSection(waiting)

  const agents = group ? agentsSection(t, group, ui) : null

  if (agents !== null) addSection(agents)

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
