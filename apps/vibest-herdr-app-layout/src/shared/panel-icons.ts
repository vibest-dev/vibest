import type { PullState } from "@vibest/state/github-pull"
import type { PanelTab } from "@vibest/state/panel-tabs"

import type { ActionIcon } from "./icons.ts"

export const PULL_ICONS = {
  open: "pull-request",
  draft: "pull-request-draft",
  merged: "git-merge",
  closed: "pull-request-closed",
} as const satisfies Record<PullState, ActionIcon>

export const PANEL_ICONS = {
  overview: "overview",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  library: "files",
  files: "folder",
  changes: "git-compare",
  prs: "pull-request",
  attention: "attention",
} as const satisfies Record<PanelTab, ActionIcon>
