import type { Theme } from "./theme-colors.ts"

export const githubPull = (url: string) => {
  const match = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(url)

  return match ? { repository: match[1].toLowerCase(), number: match[2] } : null
}

export type PullState = "open" | "draft" | "merged" | "closed"

export const PULL_STATES: readonly PullState[] = ["open", "draft", "merged", "closed"]

export const PULL_LABELS = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
} as const satisfies Record<PullState, string>

export const PULL_ICONS = {
  open: "mods/vibest-agents/pull-request.svg",
  draft: "mods/vibest-prs/pull-request-draft.svg",
  merged: "mods/vibest-prs/git-merge.svg",
  closed: "mods/vibest-prs/pull-request-closed.svg",
} as const satisfies Record<PullState, string>

export const pullColor = (t: Theme, state: PullState) =>
  ({ open: t.ansi2, draft: t.muted, merged: t.ansi5, closed: t.ansi1 })[state]

const GITHUB = "github.com/"

export const githubRepositories = (repositories: readonly { path: string; identity: string | null }[]) =>
  repositories.flatMap(({ path, identity }) =>
    identity?.startsWith(GITHUB) ? [{ path, name: identity.slice(GITHUB.length) }] : [],
  )
