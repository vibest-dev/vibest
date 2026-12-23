import type { PullState } from "@vibest/state/github-pull"

export const PULL_ICONS = {
  open: "mods/vibest-agents/pull-request.svg",
  draft: "mods/vibest-prs/pull-request-draft.svg",
  merged: "mods/vibest-prs/git-merge.svg",
  closed: "mods/vibest-prs/pull-request-closed.svg",
} as const satisfies Record<PullState, string>
