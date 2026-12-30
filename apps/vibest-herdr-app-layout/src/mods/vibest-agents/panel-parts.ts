import { NO_PROJECT } from "@vibest/state/panel-data"
import type { Element } from "gpui-kit"

import { readable } from "../../shared/controls.ts"
import { issueStatusIcon } from "../../shared/issue-body.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { PANEL_INSET } from "../../shared/tokens.ts"

export const statusIcon = issueStatusIcon

export const paneText = (t: Theme, text: string): Element =>
  readable("panel-note", text).px(PANEL_INSET).pb(PANEL_INSET).text_size(BODY).text_color(t.muted)

export const noProject = (t: Theme): Element => paneText(t, NO_PROJECT)
