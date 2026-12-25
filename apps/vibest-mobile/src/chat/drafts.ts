import type { StoredWords } from "@vibest/app-api/draft"

import { readStored, writeStored } from "../storage"

const nameOf = (sessionId: string) => `draft-${sessionId}`

export const DRAFTS: StoredWords = {
  read: (sessionId) => readStored(nameOf(sessionId)) ?? "",
  write: (sessionId, text) => writeStored(nameOf(sessionId), text),
}
