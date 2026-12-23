export const githubPull = (url: string) => {
  const match = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(url)

  return match ? { repository: match[1]!.toLowerCase(), number: match[2]! } : null
}

export type PullState = "open" | "draft" | "merged" | "closed"

export const PULL_STATES: readonly PullState[] = ["open", "draft", "merged", "closed"]

export const PULL_LABELS = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
} as const satisfies Record<PullState, string>

export const pullColor = <Color>(
  t: { readonly ansi1: Color; readonly ansi2: Color; readonly ansi5: Color; readonly muted: Color },
  state: PullState,
): Color => ({ open: t.ansi2, draft: t.muted, merged: t.ansi5, closed: t.ansi1 })[state]

const GITHUB = "github.com/"

export const githubRepositories = (repositories: readonly { path: string; identity: string | null }[]) =>
  repositories.flatMap(({ path, identity }) =>
    identity?.startsWith(GITHUB) ? [{ path, name: identity.slice(GITHUB.length) }] : [],
  )
