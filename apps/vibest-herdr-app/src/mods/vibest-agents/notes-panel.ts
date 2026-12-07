import { div, type Element } from "gpui-kit"

import { PANE_TEXT_X, PANE_TEXT_Y } from "../../shared/metrics.ts"
import { TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"

export const notesBody = (t: Theme): Element =>
  div()
    .px(PANE_TEXT_X)
    .py(PANE_TEXT_Y)
    .text_size(TEXT())
    .text_color(t.muted)
    .child("Project notes are not available in this panel yet.")
