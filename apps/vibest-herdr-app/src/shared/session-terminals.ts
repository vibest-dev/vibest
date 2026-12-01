import { setShared, shared } from "herdr"

import type { VibestSession } from "./vibest-model.ts"

const SESSION_TERMINALS_KEY = "vibest.session-terminals"

const emptySet: ReadonlySet<string> = new Set()
const cache = { raw: "", value: emptySet }

export const readSessionTerminals = (): ReadonlySet<string> => {
  const raw = String(shared(SESSION_TERMINALS_KEY) ?? "")

  if (raw !== cache.raw) {
    cache.raw = raw

    try {
      const parsed: readonly string[] = raw === "" ? [] : JSON.parse(raw)

      cache.value = Array.isArray(parsed) ? new Set(parsed.map(String)) : emptySet
    } catch {
      cache.value = emptySet
    }
  }

  return cache.value
}

export const publishSessionTerminals = (sessions: readonly VibestSession[]): void => {
  const sorted = [...new Set(sessions.flatMap((s) => (s.terminal === null ? [] : [s.terminal])))].sort()
  const raw = JSON.stringify(sorted)

  if (String(shared(SESSION_TERMINALS_KEY) ?? "") !== raw) setShared(SESSION_TERMINALS_KEY, raw)
}
