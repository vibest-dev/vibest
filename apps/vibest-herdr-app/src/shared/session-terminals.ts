import { setShared, shared } from "herdr"

import type { VibestSession } from "./vibest-model.ts"

const SESSION_TERMINALS_KEY = "vibest.session-terminals"

export const readSessionTerminals = (): ReadonlySet<string> => {
  const raw = String(shared(SESSION_TERMINALS_KEY) ?? "")
  const terminals: readonly string[] = raw === "" ? [] : JSON.parse(raw)

  return new Set(terminals)
}

export const publishSessionTerminals = (sessions: readonly VibestSession[]): void => {
  const sorted = [...new Set(sessions.flatMap((s) => (s.terminal === null ? [] : [s.terminal])))].sort()
  const raw = JSON.stringify(sorted)

  if (String(shared(SESSION_TERMINALS_KEY) ?? "") !== raw) setShared(SESSION_TERMINALS_KEY, raw)
}
