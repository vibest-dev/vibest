import { hasPull } from "@vibest/state/issues"
import type { VibestIssue } from "@vibest/state/project-focus"
import { NO_PULLS, type PullList, type PullRow } from "@vibest/state/pulls"
import { type ReadyToReview, reviewPullsKey } from "@vibest/state/review"
import type { exec } from "herdr"

import { GitHub, type GitHubPlace } from "../../shared/github.ts"
import type { ReviewSpawner } from "./review-work.ts"

export type ReadPullList = (place: GitHubPlace, known: PullList, show: (list: PullList) => void) => Promise<PullList>

export type PullsScope = "overview" | "issue"

export interface PullsDemand {
  readonly scope: PullsScope
  readonly readKey: string
}

export const pullsDemand = (options: {
  readonly overviewShown: boolean
  readonly showingIssues: boolean
  readonly projectKey: string
  readonly ready: ReadyToReview
  readonly activeIssue: VibestIssue | null
  readonly bundleLoadedAt: number
}): PullsDemand | null => {
  if (options.overviewShown) {
    const readKey = reviewPullsKey(options.projectKey, options.ready)

    return readKey === null ? null : { scope: "overview", readKey }
  }

  if (options.showingIssues && options.activeIssue !== null && hasPull(options.activeIssue)) {
    return { scope: "issue", readKey: `issues:${options.projectKey}:${options.bundleLoadedAt}` }
  }

  return null
}

export const githubPullReader = (run: typeof exec): ReadPullList => {
  const github = new GitHub(run)

  return (place, known, show) => github.list(place, known, (list) => show(list))
}

export class ReviewPulls {
  private readonly lists = new Map<string, PullList>()
  private readonly askedKeys = new Map<string, string>()
  private readonly readingKeys = new Map<string, string>()
  private active: { readonly projectKey: string; readonly scope: PullsScope } | null = null

  constructor(private readonly read: ReadPullList) {}

  rows(projectKey: string): readonly PullRow[] {
    return this.lists.get(projectKey)?.rows ?? []
  }

  leave(projectKey: string): void {
    this.askedKeys.delete(projectKey)
    this.readingKeys.delete(projectKey)

    if (this.active?.projectKey === projectKey) this.active = null
  }

  follow(projectKey: string, demand: PullsDemand | null, place: GitHubPlace | null, cx: ReviewSpawner): void {
    const nextScope = demand?.scope ?? null

    if (this.active !== null && (this.active.projectKey !== projectKey || this.active.scope !== nextScope)) {
      this.leave(this.active.projectKey)
    }

    if (demand === null) return

    this.active = { projectKey, scope: demand.scope }
    this.syncOnce(projectKey, demand.readKey, place, cx)
  }

  syncOnce(projectKey: string, readKey: string | null, place: GitHubPlace | null, cx: ReviewSpawner): void {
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
