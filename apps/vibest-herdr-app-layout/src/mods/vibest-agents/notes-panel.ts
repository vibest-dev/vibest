import { LOADING, type ProjectBundle } from "@vibest/state/panel-data"
import type { ProjectMember } from "@vibest/state/project-groups"
import { v_flex } from "gpui-base"
import type { Element } from "gpui-kit"

import { button, readable } from "../../shared/controls.ts"
import { markdownView } from "../../shared/file-editor.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { PANEL_INSET } from "../../shared/tokens.ts"
import { noProject, paneText } from "./panel-parts.ts"

const LOAD_FAILED = "Couldn't load notes"

export const notesBody = (t: Theme, member: ProjectMember | null, bundle: ProjectBundle | null): Element => {
  if (!member) return noProject(t)

  if (bundle?.notes) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .when(bundle.loadFailed, (el) =>
        el.child(
          readable("notes-failed", LOAD_FAILED).px(PANEL_INSET).pt(PANEL_INSET).text_size(META).text_color(t.dim),
        ),
      )
      .child(
        button("notes", bundle.notes)
          .role("label")
          .tab_stop(false)
          .size_full()
          .child(markdownView(`notes-${bundle.memberKey}`, bundle.notes, t.foreground, BODY)),
      )
  }

  if (bundle?.loadFailed) return paneText(t, LOAD_FAILED)

  if (!bundle || bundle.loadedAt === 0) return paneText(t, LOADING)

  if (bundle.notes === undefined) return paneText(t, member.machine === undefined ? LOAD_FAILED : LOADING)

  return paneText(t, "No notes yet.")
}
