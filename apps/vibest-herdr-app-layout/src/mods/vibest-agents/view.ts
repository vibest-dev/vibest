import type { ProjectBundle } from "@vibest/state/panel-data"
import type { PanelBadges } from "@vibest/state/panel-state"
import { openIssueCount } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import type { Selected } from "../../shared/session-ui.ts"
import { META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { PANEL_INSET, ROW_HEIGHT } from "../../shared/tokens.ts"
import { agentsBody } from "./agents-panel.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { issuesBody } from "./issues-panel.ts"
import { notesBody } from "./notes-panel.ts"
import { overviewBody } from "./overview-panel.ts"

const inspectorBody = (
  t: Theme,
  shown: Selected | null,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  switch (ui.tab) {
    case "overview":
      return overviewBody(t, shown, member, bundle, state, ui.attention, ui.work)
    case "agents":
      return agentsBody(t, shown, state, now, ui)
    case "issues":
      return issuesBody(t, shown?.group, member, bundle, ui)
    case "library":
      return ui.library.body(t, shown?.group.label, member, bundle, ui.flipped, ui.toggleGroup)
    case "notes":
      return notesBody(t, member, bundle)
  }
}

const panelNote = (t: Theme, note: string): Element =>
  div().h(ROW_HEIGHT).px(PANEL_INSET).flex_none().truncate().text_size(META).text_color(t.dim).child(note)

export const inspectorView = (
  t: Theme,
  shown: Selected | null,
  member: ProjectMember | null,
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
    .overflow_hidden()
    .track_focus(ui.handle)
    .on_mouse_down("left", (_e, cx) => ui.focusPanel(cx))
    .on_key_down((e, cx) => ui.onKeyDown(e, cx))
    .child(inspectorBody(t, shown, member, bundle, state, now, ui))
    .when(ui.tab === "agents" && state.note !== "", (el) => el.child(panelNote(t, state.note)))
}

export const inspectorBadges = (agents: InspectorUi["agents"], bundle: ProjectBundle | null): PanelBadges => ({
  agents: agents.reduce((n, row) => n + (row.folded ? 1 + row.under : 1), 0),
  issues: bundle ? openIssueCount(bundle.issues) : 0,
})
