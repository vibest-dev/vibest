import type { PullState } from "@vibest/state/github-pull"
import type { PanelTab } from "@vibest/state/panel-tabs"

export const PULL_ICONS = {
  open: "mods/vibest-agents/pull-request.svg",
  draft: "mods/vibest-prs/pull-request-draft.svg",
  merged: "mods/vibest-prs/git-merge.svg",
  closed: "mods/vibest-prs/pull-request-closed.svg",
} as const satisfies Record<PullState, string>

export const PANEL_ICONS = {
  overview: "mods/vibest-panel-tabs/overview.svg",
  attention: "mods/vibest-sidebar/attention.svg",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  library: "files",
  files: "folder",
  changes: "git-compare",
  prs: "mods/vibest-agents/pull-request.svg",
} as const satisfies Record<PanelTab, string>
