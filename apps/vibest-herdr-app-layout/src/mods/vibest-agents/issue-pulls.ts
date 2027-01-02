import { hasPull } from "@vibest/state/issues"
import type { VibestIssue } from "@vibest/state/project-focus"
import { NO_PULLS, type PullList, type PullRow } from "@vibest/state/pulls"
import type { exec } from "herdr"

import { GitHub, type GitHubPlace } from "../../shared/github.ts"

export type ReadPullList = (place: GitHubPlace, known: PullList, show: (list: PullList) => void) => Promise<PullList>

export type PullsSpawner = {
  spawn(run: (task: { notify(): void }) => Promise<void>): void
}

// An open issue, or Attention, which opens issues and pull requests in place.
export const pullsDemand = (options: {
  readonly showingIssues: boolean
  readonly showingAttention: boolean
  readonly projectKey: string
  readonly activeIssue: VibestIssue | null
  readonly issues: readonly VibestIssue[]
  readonly bundleLoadedAt: number
}): string | null =>
  (options.showingIssues && options.activeIssue !== null && hasPull(options.activeIssue)) ||
  (options.showingAttention && options.issues.some(hasPull))
    ? `issues:${options.projectKey}:${options.bundleLoadedAt}`
    : null

export const githubPullReader = (run: typeof exec): ReadPullList => {
  const github = new GitHub(run)

  return (place, known, show) => github.list(place, known, (list) => show(list))
}

export class IssuePulls {
  private readonly lists = new Map<string, PullList>()
  private readonly askedKeys = new Map<string, string>()
  private readonly readingKeys = new Map<string, string>()
  private active: string | null = null

  constructor(private readonly read: ReadPullList) {}

  rows(projectKey: string): readonly PullRow[] {
    return this.lists.get(projectKey)?.rows ?? []
  }

  leave(projectKey: string): void {
    this.askedKeys.delete(projectKey)
    this.readingKeys.delete(projectKey)

    if (this.active === projectKey) this.active = null
  }

  follow(projectKey: string, readKey: string | null, place: GitHubPlace | null, cx: PullsSpawner): void {
    if (this.active !== null && (this.active !== projectKey || readKey === null)) this.leave(this.active)

    if (readKey === null) return

    this.active = projectKey
    this.syncOnce(projectKey, readKey, place, cx)
  }

  syncOnce(projectKey: string, readKey: string | null, place: GitHubPlace | null, cx: PullsSpawner): void {
    if (readKey === null || place === null || place.repositories.length === 0) return

    if (this.askedKeys.get(projectKey) === readKey || this.readingKeys.get(projectKey) === readKey) return

    this.readingKeys.set(projectKey, readKey)
    const known = this.lists.get(projectKey) ?? NO_PULLS

    cx.spawn(async (task) => {
      try {
        const fresh = await this.read(place, known, (partial) => {
          if (this.readingKeys.get(projectKey) === readKey) {
            this.lists.set(projectKey, partial)
            task.notify()
          }
        })

        if (this.readingKeys.get(projectKey) === readKey) this.lists.set(projectKey, fresh)
      } catch {
        this.lists.set(projectKey, this.lists.get(projectKey) ?? known)
      } finally {
        if (this.readingKeys.get(projectKey) === readKey) {
          this.readingKeys.delete(projectKey)
          this.askedKeys.set(projectKey, readKey)
          task.notify()
        }
      }
    })
  }
}
