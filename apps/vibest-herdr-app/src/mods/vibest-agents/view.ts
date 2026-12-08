import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { PANE_TEXT_X } from "../../shared/metrics.ts"
import type { PanelBadges } from "../../shared/panel-tabs.ts"
import { groupAgents, type MachineMember, mainSession, type ProjectGroup } from "../../shared/project-groups.ts"
import type { Selected } from "../../shared/session-ui.ts"
import { SMALL } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS, ROW_HEIGHT } from "../../shared/tokens.ts"
import type { VibestState } from "../../shared/vibest-model.ts"
import { agentsBody } from "./agents-panel.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { issuesBody } from "./issues-panel.ts"
import { notesBody } from "./notes-panel.ts"
import { overviewBody } from "./overview-panel.ts"
import { openIssueCount, type ProjectBundle } from "./panel-data.ts"

export const shownGroup = (groups: readonly ProjectGroup[], chosen: Selected | null): Selected | null => {
  const [first] = groups

  return chosen ?? (first ? { group: first, top: mainSession(first.tops) } : null)
}

const inspectorBody = (
  t: Theme,
  shown: Selected | null,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  switch (ui.tab) {
    case "overview":
      return overviewBody(t, shown, member, bundle)
    case "agents":
      return agentsBody(t, shown, bundle, state, now, ui)
    case "issues":
      return issuesBody(t, shown?.group, member, bundle, ui)
    case "notes":
      return notesBody(t, member, bundle)
  }
}

const panelNote = (t: Theme, note: string): Element =>
  div().h(ROW_HEIGHT).px(PANE_TEXT_X).flex_none().truncate().text_size(SMALL()).text_color(t.dim).child(note)

export const inspectorView = (
  t: Theme,
  shown: Selected | null,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  return v_flex()
    .id("agents")
    .size_full()
    .min_h(0)
    .bg(t.background)
    .border(1)
    .border_color(t.border)
    .rounded(RADIUS)
    .overflow_hidden()
    .track_focus(ui.handle)
    .on_mouse_down("left", (_e, cx) => ui.focusPanel(cx))
    .on_key_down((e, cx) => ui.onKeyDown(e, cx))
    .child(inspectorBody(t, shown, member, bundle, state, now, ui))
    .when(ui.tab === "agents" && state.note !== "", (el) => el.child(panelNote(t, state.note)))
}

export const inspectorBadges = (shown: Selected | null, bundle: ProjectBundle | null): PanelBadges => ({
  agents: shown ? groupAgents(shown.group, shown.top).length : 0,
  issues: bundle ? openIssueCount(bundle.issues) : 0,
  attention: bundle?.attention.length ?? 0,
})
