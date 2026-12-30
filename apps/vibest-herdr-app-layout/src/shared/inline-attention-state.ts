import type { Waiting } from "@vibest/state/asked"

import { askKey, chosenOf } from "./attention-selection.ts"

export type StepDirection = "up" | "down" | "home" | "end"

export type InlineScrollGoal =
  | { readonly kind: "section" }
  | { readonly kind: "item"; readonly key: string; readonly waitingForForm: boolean }

export interface VisibleInlineAttention {
  readonly openKey: string | null
  readonly forgotten: string | null
}

export interface StepResult {
  readonly target: string | null
  readonly forgotten: string | null
}

export class InlineAttentionState {
  private readonly openByScope = new Map<string, string | null>()
  private readonly anchorByScope = new Map<string, string | null>()
  private seenClosed: string | null = null
  private scrollGoal: InlineScrollGoal | null = null

  openKey(scope: string): string | null {
    return this.openByScope.get(scope) ?? null
  }

  anchorKey(scope: string): string | null {
    return this.anchorByScope.get(scope) ?? null
  }

  toggle(scope: string, key: string): string | null {
    const current = this.openKey(scope)

    this.anchorByScope.set(scope, key)

    if (current === key) {
      this.openByScope.set(scope, null)
      this.scrollGoal = null

      return this.takeSeenClosed(null)
    }

    this.openByScope.set(scope, key)
    this.scrollGoal = { kind: "item", key, waitingForForm: false }

    return this.takeSeenClosed(null)
  }

  select(scope: string, key: string): string | null {
    this.openByScope.set(scope, key)
    this.anchorByScope.set(scope, key)
    this.scrollGoal = { kind: "item", key, waitingForForm: false }

    return this.takeSeenClosed(null)
  }

  fold(scope: string): string | null {
    if (this.openKey(scope) === null) return null

    this.openByScope.set(scope, null)
    this.scrollGoal = null

    return this.takeSeenClosed(null)
  }

  step(scope: string, orderedKeys: readonly string[], direction: StepDirection, allowFromEmpty: boolean): StepResult {
    if (orderedKeys.length === 0) return { target: null, forgotten: null }

    const open = this.openKey(scope)
    const current = open ?? this.anchorKey(scope)

    if (current === null && !allowFromEmpty) return { target: null, forgotten: null }

    const pos = current === null ? -1 : orderedKeys.indexOf(current)
    let nextIndex: number | null = null

    if (direction === "home") nextIndex = 0
    else if (direction === "end") nextIndex = orderedKeys.length - 1
    else if (direction === "down") {
      if (pos < 0) nextIndex = 0
      else if (pos + 1 < orderedKeys.length) nextIndex = pos + 1
    } else if (pos < 0) nextIndex = orderedKeys.length - 1
    else if (pos > 0) nextIndex = pos - 1

    const target = nextIndex === null ? null : (orderedKeys[nextIndex] ?? null)

    if (target === null || target === open) return { target: null, forgotten: null }

    return { target, forgotten: this.select(scope, target) }
  }

  requestSection(): void {
    this.scrollGoal = { kind: "section" }
  }

  reveal(scope: string): void {
    const key = this.openKey(scope)

    if (key !== null) this.scrollGoal = { kind: "item", key, waitingForForm: false }
  }

  answered(scope: string, key: string): void {
    if (this.openKey(scope) === key) this.openByScope.set(scope, null)

    if (this.anchorKey(scope) === key) this.anchorByScope.set(scope, null)

    if (this.scrollGoal?.kind === "item" && this.scrollGoal.key === key) this.scrollGoal = null
  }

  leave(): string | null {
    this.scrollGoal = null
    this.anchorByScope.clear()

    return this.takeSeenClosed(null)
  }

  syncVisible(scope: string, items: readonly Waiting[], isClosed: (item: Waiting) => boolean): VisibleInlineAttention {
    const current = this.openKey(scope)
    const chosen = chosenOf(items, current)
    const nextKey = chosen ? askKey(chosen) : null

    if (nextKey !== current) this.openByScope.set(scope, nextKey)

    const anchor = this.anchorKey(scope)

    if (anchor !== null) {
      const matched = chosenOf(items, anchor)
      const nextAnchor = matched ? askKey(matched) : null

      if (nextAnchor !== anchor) this.anchorByScope.set(scope, nextAnchor)
    }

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

const HEADING_DRAG_SLOP = 3

interface HeadingPress {
  readonly key: string
  readonly x: number
  readonly y: number
  dragged: boolean
  selected: boolean
}

export class HeadingPressTracker {
  private press: HeadingPress | null = null

  start(key: string, x: number, y: number, clickCount: number): void {
    this.press = { key, x, y, dragged: clickCount > 1, selected: false }
  }

  move(key: string, x: number, y: number): void {
    if (this.press?.key !== key) return

    if (Math.hypot(x - this.press.x, y - this.press.y) > HEADING_DRAG_SLOP) this.press.dragged = true
  }

  release(key: string, x: number, y: number, clickCount: number): void {
    if (this.press?.key !== key) return

    if (clickCount > 1 || Math.hypot(x - this.press.x, y - this.press.y) > HEADING_DRAG_SLOP) {
      this.press.dragged = true
    }
  }

  selected(key: string): void {
    if (this.press?.key === key) this.press.selected = true
  }

  takeFold(key: string, clickCount: number): boolean {
    const press = this.press

    this.press = null

    if (clickCount === 0) return true

    if (clickCount > 1) return false

    if (press !== null && press.key === key && (press.dragged || press.selected)) return false

    return true
  }

  clear(): void {
    this.press = null
  }
}
