import type { ProjectBundle } from "@vibest/state/panel-data"
import { fullName, type ProjectMember } from "@vibest/state/project-groups"
import { sessionKey, type VibestState } from "@vibest/state/vibest-model"
import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"
import { panes } from "herdr"

import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import type { Selected } from "../../shared/session-ui.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { PANEL_INSET, ROW_HEIGHT } from "../../shared/tokens.ts"
import { agentsBody } from "./agents-panel.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { issueDetailBody, issuesBody } from "./issues-panel.ts"
import { notesBody } from "./notes-panel.ts"
import { overviewBody } from "./overview-panel.ts"
import { paneText } from "./panel-parts.ts"

const inspectorBody = (
  t: Theme,
  shown: Selected | null,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  if (ui.keptIssue !== null) return issueDetailBody(t, ui.keptIssue, bundle, ui, null)

  switch (ui.tab) {
    case "overview":
      return overviewBody(t, shown, member, bundle, state, now, ui)
    case "attention":
      return shown
        ? ui.attentionView.renderProjectView(t, state, ui.groups, shown.group, now, ui.attentionVisible, {
            folder: bundle?.info ?? null,
            folderMemberKey: bundle?.memberKey ?? null,
            issues: bundle?.issues ?? [],
            pulls: ui.ready.knownPulls,
            panelKey: ui.panelKey,
            savedQuestion: ui.savedAttentionQuestion,
          })
        : paneText(t, "No vibest project selected.")
    case "agents":
      return agentsBody(t, shown, state, now, ui)
    case "issues":
      return issuesBody(t, shown?.group, member, bundle, ui)
    case "library": {
      const focus = focusedVibestSession(ui.groups, state.sessions, panes())

      return ui.library.body(t, shown ? fullName(shown.group) : undefined, member, bundle, ui.flipped, ui.toggleGroup, {
        openDoc: ui.openLibraryDoc,
        listShown: ui.libraryListShown,
        width: ui.width,
        onFocus: ui.onDocFocus,
        openFile: ui.openListDoc,
        onPress: ui.onMouseDown,
        comments: {
          state,
          groups: ui.groups,
          currentGroup: shown?.group ?? null,
          issues: bundle?.issues ?? [],
          openSessionKey: focus === null ? null : sessionKey(focus.session.session),
        },
      })
    }

    case "notes":
      return notesBody(t, member, bundle)
  }
}

const panelNote = (t: Theme, note: string): Element =>
  div().h(ROW_HEIGHT).px(PANEL_INSET).flex_none().truncate().text_size(BODY).text_color(t.muted).child(note)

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
    .overflow_hidden()
    .on_size_change((size, cx) => ui.resize(size.width, cx))
    .track_focus(ui.handle)
    .on_mouse_down("left", (e, cx) => {
      ui.onMouseDown(e, cx)
    })
    .on_key_down((e, cx) => ui.onKeyDown(e, cx))
    .child(inspectorBody(t, shown, member, bundle, state, now, ui))
    .when(ui.keptIssue === null && ui.tab === "agents" && state.note !== "", (el) => el.child(panelNote(t, state.note)))
}
