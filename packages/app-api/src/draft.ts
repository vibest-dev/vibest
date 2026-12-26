import { useCallback, useMemo, useSyncExternalStore } from "react"

import { listeners } from "./listeners.ts"
import type { Attached } from "./turns.ts"

export interface Attachment extends Omit<Attached, "place"> {
  readonly content: Uint8Array
}

export interface Draft {
  readonly text: string
  readonly files: readonly Attachment[]
  readonly requestId?: string
}

export interface StoredWords {
  readonly read: (sessionId: string) => string
  readonly write: (sessionId: string, text: string) => void
}

export const EMPTY: Draft = { text: "", files: [] }

const isEmpty = ({ text, files }: Draft) => text === "" && files.length === 0

export const joined = (first: Draft, then: Draft): Draft => {
  if (isEmpty(first)) return then

  if (isEmpty(then)) return first

  return {
    text: [first.text, then.text].filter(Boolean).join("\n\n"),
    files: [...first.files, ...then.files],
  }
}

const drafts = new Map<string, Draft>()

const changes = listeners()

const keptOf = (sessionId: string, stored: StoredWords): Draft => {
  const known = drafts.get(sessionId) ?? { text: stored.read(sessionId), files: [] }

  drafts.set(sessionId, known)

  return known
}

export const useUnsentText = (sessionId: string, stored: StoredWords): string =>
  useSyncExternalStore(changes.on, () => keptOf(sessionId, stored).text.trim())

export const useUnsent = (sessionIds: readonly string[], stored: StoredWords): ReadonlySet<string> => {
  const unsent = useSyncExternalStore(changes.on, () =>
    sessionIds.filter((sessionId) => keptOf(sessionId, stored).text.trim() !== "").join(" "),
  )

  return useMemo(() => new Set(unsent.split(" ")), [unsent])
}

export const useDraft = (sessionId: string, stored: StoredWords) => {
  const read = useCallback(() => keptOf(sessionId, stored), [sessionId, stored])

  const change = useCallback(
    (update: (now: Draft) => Draft) => {
      const before = read()
      const next = update(before)

      if (next === before) return
      drafts.set(sessionId, next)

      if (next.text !== before.text) stored.write(sessionId, next.text)

      changes.tell()
    },
    [read, sessionId, stored],
  )

  return [useSyncExternalStore(changes.on, read), change, read] as const
}
