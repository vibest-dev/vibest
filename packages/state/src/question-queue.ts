import { type Evidence, sameEvidenceKind } from "./evidence.ts"

export interface QueueChoice {
  readonly key: string | null
  readonly isOpen: boolean
  readonly index: number
  readonly dismissed: boolean
}

export const EMPTY_CHOICE: QueueChoice = { key: null, isOpen: false, index: 0, dismissed: false }

export interface QueueStep {
  readonly choice: QueueChoice
  readonly current: string | null
  readonly prev: string | null
  readonly next: string | null
  readonly pos: number
  readonly total: number
}

const matchesKey = (listed: readonly string[], key: string | null): number => {
  if (key === null) return -1

  const exact = listed.indexOf(key)

  if (exact >= 0) return exact

  if (key.endsWith(":")) return listed.findIndex((each) => each.startsWith(key))

  return -1
}

export const followQueue = (
  choice: QueueChoice,
  listed: readonly string[],
  autoOpen: boolean,
  preferred: readonly string[] = [],
): QueueStep => {
  const total = listed.length

  if (total === 0) {
    return {
      choice: { ...choice, key: null, isOpen: false, index: 0 },
      current: null,
      prev: null,
      next: null,
      pos: 0,
      total: 0,
    }
  }

  if (autoOpen && choice.dismissed && !choice.isOpen) {
    return { choice, current: null, prev: null, next: null, pos: 0, total }
  }

  if (!autoOpen && !choice.isOpen) {
    return { choice: { ...choice, key: null, index: 0 }, current: null, prev: null, next: null, pos: 0, total }
  }

  let current: string | null = null
  const preferredHit = preferred.length > 0 ? matchesKey(preferred, choice.key) : -1

  if (preferredHit >= 0) {
    current = preferred[preferredHit]!
  } else if (preferred.length > 0 && choice.key === null && autoOpen) {
    current = preferred[0]!
  } else {
    const existing = matchesKey(listed, choice.key)

    if (existing >= 0) current = listed[existing]!
    else current = listed[Math.min(choice.index, total - 1)] ?? listed[0] ?? null
  }

  if (current === null) {
    return {
      choice: { ...choice, key: null, isOpen: false, index: 0 },
      current: null,
      prev: null,
      next: null,
      pos: 0,
      total,
    }
  }

  const pos = listed.indexOf(current)
  const safePos = pos < 0 ? 0 : pos

  return {
    choice: { key: current, isOpen: true, index: safePos, dismissed: false },
    current,
    prev: safePos > 0 ? listed[safePos - 1]! : null,
    next: safePos + 1 < total ? listed[safePos + 1]! : null,
    pos: safePos,
    total,
  }
}

export const selectInQueue = (choice: QueueChoice, key: string): QueueChoice => ({
  ...choice,
  key,
  isOpen: true,
  dismissed: false,
})

export const toggleInQueue = (choice: QueueChoice, key: string): QueueChoice =>
  choice.isOpen && choice.key === key ? { ...choice, key: null, isOpen: false, index: 0 } : selectInQueue(choice, key)

export const putAwayInQueue = (choice: QueueChoice, isPage: boolean): QueueChoice => ({
  key: null,
  isOpen: false,
  index: 0,
  dismissed: isPage,
})

export const nextEvidence = (items: readonly Evidence[], active: Evidence | null, delta: 1 | -1): Evidence | null => {
  if (items.length === 0) return null

  const current = active === null ? -1 : items.findIndex((item) => sameEvidenceKind(item.kind, active.kind))

  if (current < 0) return delta > 0 ? items[0]! : items[items.length - 1]!

  const next = (current + delta + items.length) % items.length

  return items[next]!
}
