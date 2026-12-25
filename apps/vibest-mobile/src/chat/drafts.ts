import type { Drafts } from "@vibest/app-api/chat"

import { readStored, writeStored } from "../storage"

const nameOf = (sessionId: string) => `draft-${sessionId}`

export const DRAFTS: Drafts = {
  read: (sessionId) => readStored(nameOf(sessionId)) ?? "",
  write: (sessionId, text) => writeStored(nameOf(sessionId), text),
}
