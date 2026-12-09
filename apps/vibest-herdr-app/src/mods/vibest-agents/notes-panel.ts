import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { markdownView } from "../../shared/file-editor.ts"
import { PANE_TEXT_X, PANE_TEXT_Y } from "../../shared/metrics.ts"
import type { MachineMember } from "../../shared/project-groups.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { LOADING, type ProjectBundle } from "./panel-data.ts"
import { elsewhere, noProject, paneText } from "./panel-parts.ts"

const LOAD_FAILED = "Couldn't load notes"

export const notesBody = (t: Theme, member: MachineMember | null, bundle: ProjectBundle | null): Element => {
  if (!member) return noProject(t)

  if (member.machine !== LOCAL) return elsewhere(t)

  const failed = bundle?.failure === "load"

  if (bundle?.notes) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .when(failed, (el) =>
        el.child(div().px(PANE_TEXT_X).pt(PANE_TEXT_Y).text_size(SMALL()).text_color(t.dim).child(LOAD_FAILED)),
      )
      .child(markdownView(`notes-${bundle.memberKey}`, bundle.notes, t.foreground, TEXT()))
  }

  if (failed) return paneText(t, LOAD_FAILED)

  if (!bundle || bundle.loadedAt === 0) return paneText(t, LOADING)

  return paneText(t, "No notes yet.")
}
