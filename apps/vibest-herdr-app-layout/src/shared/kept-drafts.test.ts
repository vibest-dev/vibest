import { waiting } from "@vibest/state/asked"
import { MINI, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it } from "vitest"

import { askKey, chosenOf } from "./attention-selection.ts"
import { KeptDrafts } from "./kept-drafts.ts"

const ref = { environmentId: MINI, sessionId: "ses_1", requestId: "r1", createdAt: 10 }
const agent = sessionOf({ environmentId: MINI, sessionId: "ses_1", status: "blocked" })
const state = { ...emptyState(""), sessions: [agent] }

const items = (...ids: readonly string[]) =>
  waiting(
    state,
    [],
    ids.map((requestId) => ({ ...ref, requestId })),
  )

it("keeps what was written in a question that closed elsewhere until it was seen, and nothing else", () => {
  const drafts = new KeptDrafts((key) => key === askKey(ref))

  expect(drafts.unlisted(items("r1", "r2"))).toEqual([])
  expect(drafts.unlisted(items("r3")).map(askKey)).toEqual([askKey(ref)])
  expect(drafts.has(askKey({ ...ref, requestId: "r2" }))).toBe(false)
  drafts.forget(askKey(ref))
  expect(drafts.unlisted(items("r3"))).toEqual([])
  expect(drafts.has(askKey(ref))).toBe(false)
})

it("keeps the words of a question that is open again", () => {
  const drafts = new KeptDrafts(() => true)

  drafts.unlisted(items("r1"))
  drafts.unlisted(items("r2"))
  expect(drafts.unlisted(items("r1", "r2"))).toEqual([])
  drafts.forget(askKey(ref))
  expect(drafts.has(askKey(ref))).toBe(true)
})

it("shows the list until an item is chosen, and stays on a question while it is being read", () => {
  const read = items("r1", "r2")
  const [unread] = waiting(state, [], [])

  expect(chosenOf(read, null)).toBeNull()
  expect(chosenOf(read, "gone")).toBeNull()
  expect(chosenOf(read, askKey({ ...ref, requestId: "r2" }))).toBe(
    read.find((item) => "agent" in item && item.requestId === "r2"),
  )
  expect(chosenOf(read, askKey(unread!))).toBe(read[0])
})
