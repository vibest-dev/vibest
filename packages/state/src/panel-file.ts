import type { PullState } from "./github-pull.ts"

export type ListTab = "issues" | "prs" | "library"

export interface FileIssue {
  readonly issueId: string
  readonly number: number
  readonly environmentId: string
}

export interface FilePull {
  readonly number: number
  readonly state: PullState
  readonly environmentId?: string
  readonly projectId?: string
}

export interface PanelFile {
  readonly path: string
  readonly on: string | null
  readonly project?: { readonly directory: string; readonly label: string }
  readonly shownAt?: number
  readonly pull?: FilePull
  readonly issue?: FileIssue
  readonly evidence?: true
}

export const issueFile = (
  environmentId: string,
  issue: { readonly issueId: string; readonly number: number },
): PanelFile => ({
  path: `issue:${environmentId}:${issue.issueId}`,
  on: null,
  issue: { issueId: issue.issueId, number: issue.number, environmentId },
})

export const listTabOf = (file: PanelFile): ListTab | null => {
  if (file.issue) return "issues"

  if (file.pull) return "prs"

  if (file.project) return "library"

  return null
}

export const sameFile = (a: PanelFile | null, b: PanelFile | null): boolean => {
  if (a === null || b === null) return false

  if (a.issue || b.issue)
    return a.issue?.environmentId === b.issue?.environmentId && a.issue?.issueId === b.issue?.issueId

  return a.path === b.path && a.on === b.on
}

export const fileName = (path: string): string => path.split("/").pop() || path
