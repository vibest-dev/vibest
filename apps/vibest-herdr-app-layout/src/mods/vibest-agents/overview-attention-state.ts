import type { Waiting } from "@vibest/state/asked"

import { askKey, chosenOf } from "../../shared/attention-selection.ts"

export type OverviewScrollGoal =
  | { readonly kind: "section" }
  | { readonly kind: "item"; readonly key: string; readonly waitingForForm: boolean }

export interface VisibleOverviewAttention {
  readonly openKey: string | null
  readonly forgotten: string | null
}

export class OverviewAttentionState {
  private readonly openByProject = new Map<string, string | null>()
  private seenClosed: string | null = null
  private scrollGoal: OverviewScrollGoal | null = null

  openKey(projectKey: string): string | null {
    return this.openByProject.get(projectKey) ?? null
  }

  toggle(projectKey: string, key: string): string | null {
    const current = this.openKey(projectKey)

    if (current === key) {
      this.openByProject.set(projectKey, null)
      this.scrollGoal = null

      return this.takeSeenClosed(null)
    }

    this.openByProject.set(projectKey, key)
    this.scrollGoal = { kind: "item", key, waitingForForm: false }

    return this.takeSeenClosed(null)
  }

  requestSection(): void {
    this.scrollGoal = { kind: "section" }
  }

  requestItem(projectKey: string, key: string): string | null {
    this.openByProject.set(projectKey, key)
    this.scrollGoal = { kind: "item", key, waitingForForm: false }

    return this.takeSeenClosed(null)
  }

  answered(projectKey: string, key: string): void {
    if (this.openKey(projectKey) === key) this.openByProject.set(projectKey, null)

    if (this.scrollGoal?.kind === "item" && this.scrollGoal.key === key) this.scrollGoal = null
  }

  leave(): string | null {
    this.scrollGoal = null

    return this.takeSeenClosed(null)
  }

  syncVisible(
    projectKey: string,
    items: readonly Waiting[],
    isClosed: (item: Waiting) => boolean,
  ): VisibleOverviewAttention {
    const current = this.openKey(projectKey)
    const chosen = chosenOf(items, current)
    const nextKey = chosen ? askKey(chosen) : null

    if (nextKey !== current) this.openByProject.set(projectKey, nextKey)

    const closedKey = chosen && isClosed(chosen) ? nextKey : null
    const forgotten = this.takeSeenClosed(closedKey)

    return { openKey: nextKey, forgotten }
  }

  takeScrollIndex(
    headingIndex: number | null,
    cardIndexes: ReadonlyMap<string, number>,
    isFormLoading: (key: string) => boolean,
  ): number | null {
    const goal = this.scrollGoal

    if (goal === null) return null

    if (goal.kind === "section") {
      if (headingIndex === null) return null

      this.scrollGoal = null

      return headingIndex
    }

    const index = cardIndexes.get(goal.key)

    if (index === undefined) return null

    const loading = isFormLoading(goal.key)

    if (loading) {
      if (goal.waitingForForm) return null

      this.scrollGoal = { kind: "item", key: goal.key, waitingForForm: true }

      return index
    }

    this.scrollGoal = null

    return index
  }

  private takeSeenClosed(nextClosed: string | null): string | null {
    const previous = this.seenClosed

    this.seenClosed = nextClosed

    return previous !== null && previous !== nextClosed ? previous : null
  }
}
