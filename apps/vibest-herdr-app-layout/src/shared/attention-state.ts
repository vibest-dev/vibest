import type { Waiting } from "@vibest/state/asked"
import { groupByProject, projectFinder } from "@vibest/state/attention"
import { type AttentionLink, sameAttentionLink } from "@vibest/state/attention-links"
import type { FileIssue } from "@vibest/state/panel-file"
import type { ProjectGroup } from "@vibest/state/project-groups"

import { askKey, chosenOf } from "./attention-selection.ts"

export const HOLD_MS = 500
export const SAID_MS = 3000

export type OpenTarget =
  | { readonly kind: "link"; readonly link: AttentionLink }
  | { readonly kind: "issue"; readonly issue: FileIssue }

export interface OpenThing {
  readonly target: OpenTarget
  unfolded: boolean
}

export interface ScopeState {
  selected: string | null
  inside: boolean
  open: OpenThing | null
  flyoutOpen: boolean
  lastOrder: readonly string[]
}

export interface SaidNote {
  readonly text: string
  readonly until: number
}

export type EscapeOutcome = "flyout" | "fold" | "close" | "back" | null

export const matchesTargetLink = (target: OpenTarget, link: AttentionLink): boolean => {
  if (target.kind === "link") return sameAttentionLink(target.link, link)

  return link.kind === "issue" && (link.number === target.issue.number || link.target === target.issue.issueId)
}

export const neighborAfterRemoval = (
  prev: readonly string[],
  current: readonly string[],
  removed: string,
): string | null => {
  if (current.length === 0) return null

  const at = prev.indexOf(removed)

  if (at < 0) return current[0] ?? null

  const present = new Set(current)

  for (let i = at + 1; i < prev.length; i++) {
    const key = prev[i]!

    if (present.has(key)) return key
  }

  for (let i = at - 1; i >= 0; i--) {
    const key = prev[i]!

    if (present.has(key)) return key
  }

  return current[0] ?? null
}

export const listedForScope = (
  scopeProjectKey: string | null,
  items: readonly Waiting[],
  groups: readonly ProjectGroup[],
): Waiting[] => {
  const projectOf = projectFinder(groups)

  const filtered =
    scopeProjectKey === null ? [...items] : items.filter((item) => projectOf(item)?.key === scopeProjectKey)

  filtered.sort((a, b) => b.updatedAt - a.updatedAt)

  if (scopeProjectKey !== null) return filtered

  return groupByProject(filtered, groups).flatMap((section) => section.items)
}

const emptyScope = (): ScopeState => ({
  selected: null,
  inside: false,
  open: null,
  flyoutOpen: false,
  lastOrder: [],
})

export class AttentionState {
  private readonly scopes = new Map<string, ScopeState>()
  said: SaidNote | null = null
  holdUntil = 0
  seenClosed: string | null = null

  scopeOf(scopeKey: string): ScopeState {
    let scope = this.scopes.get(scopeKey)

    if (!scope) {
      scope = emptyScope()
      this.scopes.set(scopeKey, scope)
    }

    return scope
  }

  peek(scopeKey: string): ScopeState | undefined {
    return this.scopes.get(scopeKey)
  }

  isInside(scopeKey: string): boolean {
    return this.scopes.get(scopeKey)?.inside ?? false
  }

  sync(scopeKey: string, isPage: boolean, items: readonly Waiting[]): Waiting | null {
    const scope = this.scopeOf(scopeKey)
    const keys = items.map(askKey)

    if (!isPage && !scope.inside) {
      scope.lastOrder = keys

      return null
    }

    const prev = scope.selected
    const kept = chosenOf(items, prev)
    const promoted = kept !== null && prev !== null && askKey(kept) !== prev

    const nextKey =
      kept !== null
        ? askKey(kept)
        : prev !== null
          ? neighborAfterRemoval(scope.lastOrder, keys, prev)
          : (keys[0] ?? null)

    if (nextKey !== prev && !promoted) scope.open = null

    if (promoted && this.seenClosed === prev) this.seenClosed = nextKey

    scope.selected = nextKey
    scope.lastOrder = keys

    if (nextKey === null) {
      scope.open = null
      scope.flyoutOpen = false

      return null
    }

    return kept ?? items.find((item) => askKey(item) === nextKey) ?? items[0] ?? null
  }

  enterQuestion(scopeKey: string, key: string): void {
    this.pickQuestion(scopeKey, key, true)
  }

  pickQuestion(scopeKey: string, key: string, closeFlyout: boolean): boolean {
    const scope = this.scopeOf(scopeKey)
    const changed = scope.selected !== key

    this.said = null
    scope.inside = true
    scope.selected = key
    scope.open = null

    if (closeFlyout) scope.flyoutOpen = false

    return changed
  }

  goBack(scopeKey: string): void {
    const scope = this.scopes.get(scopeKey)

    if (!scope) return

    scope.inside = false
    scope.open = null
    scope.flyoutOpen = false
    this.said = null
  }

  openTarget(scopeKey: string, key: string, target: OpenTarget): void {
    const scope = this.scopeOf(scopeKey)

    this.said = null
    scope.selected = key
    scope.flyoutOpen = false
    scope.open = { target, unfolded: false }
  }

  toggleCard(scopeKey: string): boolean {
    const open = this.scopes.get(scopeKey)?.open

    if (!open) return false

    open.unfolded = !open.unfolded

    return true
  }

  unfoldCard(scopeKey: string): boolean {
    const open = this.scopes.get(scopeKey)?.open

    if (!open || open.unfolded) return false

    open.unfolded = true

    return true
  }

  foldCard(scopeKey: string): boolean {
    const open = this.scopes.get(scopeKey)?.open

    if (!open || !open.unfolded) return false

    open.unfolded = false

    return true
  }

  closeOpen(scopeKey: string): boolean {
    const scope = this.scopes.get(scopeKey)

    if (!scope?.open) return false

    scope.open = null

    return true
  }

  setFlyout(scopeKey: string, open: boolean): void {
    this.scopeOf(scopeKey).flyoutOpen = open
  }

  toggleFlyout(scopeKey: string): void {
    const scope = this.scopeOf(scopeKey)

    scope.flyoutOpen = !scope.flyoutOpen
  }

  closeFlyout(scopeKey: string): boolean {
    const scope = this.scopes.get(scopeKey)

    if (!scope?.flyoutOpen) return false

    scope.flyoutOpen = false

    return true
  }

  stepQuestion(scopeKey: string, order: readonly string[], delta: -1 | 1): string | null {
    const scope = this.scopeOf(scopeKey)

    if (order.length === 0) return null

    const at = scope.selected === null ? -1 : order.indexOf(scope.selected)
    const nextIndex = at < 0 ? 0 : at + delta

    if (nextIndex < 0 || nextIndex >= order.length) return null

    const target = order[nextIndex]!

    this.pickQuestion(scopeKey, target, false)

    return target
  }

  stepLink(scopeKey: string, links: readonly AttentionLink[], delta: -1 | 1): AttentionLink | null {
    const scope = this.scopes.get(scopeKey)

    if (!scope?.open || scope.selected === null || links.length < 2) return null

    const at = links.findIndex((link) => matchesTargetLink(scope.open!.target, link))

    if (at < 0) return null

    const nextIndex = at + delta

    if (nextIndex < 0 || nextIndex >= links.length) return null

    const target = links[nextIndex]!

    this.openTarget(scopeKey, scope.selected, { kind: "link", link: target })

    return target
  }

  handleEscape(scopeKey: string, isPage: boolean): EscapeOutcome {
    if (this.closeFlyout(scopeKey)) return "flyout"

    if (this.foldCard(scopeKey)) return "fold"

    if (this.closeOpen(scopeKey)) return "close"

    if (!isPage && this.isInside(scopeKey)) {
      this.goBack(scopeKey)

      return "back"
    }

    return null
  }

  isBodyVisible(scopeKey: string): boolean {
    const open = this.scopes.get(scopeKey)?.open

    return open == null || open.unfolded
  }

  trackClosed(scopeKey: string, key: string, closed: boolean): string | null {
    const dropped = this.forgetSeenClosed(key)

    if (closed && this.isBodyVisible(scopeKey)) this.seenClosed = key
    else if (!closed && this.seenClosed === key) this.seenClosed = null

    return dropped
  }

  forgetSeenClosed(keeping: string | null): string | null {
    if (this.seenClosed === null || this.seenClosed === keeping) return null

    const dropped = this.seenClosed

    this.seenClosed = null

    return dropped
  }

  isHeld(now: number): boolean {
    return now < this.holdUntil
  }

  beginAnswer(now: number): boolean {
    if (this.isHeld(now)) return false

    this.startHold(now)

    return true
  }

  startHold(now: number): void {
    this.holdUntil = Math.max(this.holdUntil, now + HOLD_MS)
  }

  clearHold(): void {
    this.holdUntil = 0
  }

  setSaid(text: string, now: number): void {
    this.said = { text, until: now + SAID_MS }
  }

  activeSaid(now: number): string | null {
    if (this.said === null) return null

    if (now >= this.said.until) {
      this.said = null

      return null
    }

    return this.said.text
  }
}
