import { useCallback, useMemo, useSyncExternalStore } from "react"

import type { Attached } from "./turns.ts"

export interface Attachment extends Omit<Attached, "ref"> {
  readonly content: Uint8Array
}

export interface Draft {
  readonly text: string
  readonly files: readonly Attachment[]
}

export interface Typed {
  readonly controlId: string
  readonly text: string
  readonly waited: boolean
}

export interface Kept extends Draft {
  readonly typed: readonly Typed[]
}

export interface StoredWords {
  readonly read: (sessionId: string) => string
  readonly write: (sessionId: string, text: string) => void
}

export const EMPTY: Draft = { text: "", files: [] }

export const joined = (first: Draft, then: Draft): Draft => ({
  text: [first.text, then.text].filter(Boolean).join("\n\n"),
  files: [...first.files, ...then.files],
})

const drafts = new Map<string, Kept>()

const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

const keptOf = (sessionId: string, stored: StoredWords): Kept => {
  const known = drafts.get(sessionId) ?? { text: stored.read(sessionId), files: [], typed: [] }

  drafts.set(sessionId, known)

  return known
}

export const useUnsentText = (sessionId: string, stored: StoredWords): string =>
  useSyncExternalStore(subscribe, () => keptOf(sessionId, stored).text.trim())

export const useUnsent = (sessionIds: readonly string[], stored: StoredWords): ReadonlySet<string> => {
  const unsent = useSyncExternalStore(subscribe, () =>
    sessionIds.filter((sessionId) => keptOf(sessionId, stored).text.trim() !== "").join(" "),
  )

  return useMemo(() => new Set(unsent.split(" ")), [unsent])
}

export const useDraft = (sessionId: string, stored: StoredWords) => {
  const read = useCallback(() => keptOf(sessionId, stored), [sessionId, stored])

  const change = useCallback(
    (update: (now: Kept) => Kept) => {
      const before = read()
      const next = update(before)

      if (next === before) return
      drafts.set(sessionId, next)

      if (next.text !== before.text) stored.write(sessionId, next.text)

      for (const listener of listeners) listener()
    },
    [read, sessionId, stored],
  )

  return [useSyncExternalStore(subscribe, read), change] as const
}
