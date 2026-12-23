import { issueTone, NO_PROJECT } from "@vibest/state/panel-data"
import type { VibestIssueStatus } from "@vibest/state/project-focus"
import { type Element, svg } from "gpui-kit"

import { readable } from "../../shared/controls.ts"
import { CHROME_ICON } from "../../shared/icon-button.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { PANEL_INSET } from "../../shared/tokens.ts"

export const statusIcon = (t: Theme, status: VibestIssueStatus, size: number = CHROME_ICON): Element =>
  svg(`mods/vibest-agents/status-${status}.svg`)
    .size(size)
    .flex_none()
    .text_color(t[issueTone(status)] ?? t.muted)

export const paneText = (t: Theme, text: string): Element =>
  readable("panel-note", text).p(PANEL_INSET).text_size(BODY).text_color(t.muted)

export const noProject = (t: Theme): Element => paneText(t, NO_PROJECT)
