import type { PullState } from "@vibest/state/github-pull"
import type { PanelTab } from "@vibest/state/panel-tabs"

export const PULL_ICONS = {
  open: "pull-request",
  draft: "pull-request-draft",
  merged: "git-merge",
  closed: "pull-request-closed",
} as const satisfies Record<PullState, string>

export const PANEL_ICONS = {
  overview: "overview",
  attention: "attention",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  library: "files",
  files: "folder",
  changes: "git-compare",
  prs: "pull-request",
} as const satisfies Record<PanelTab, string>
