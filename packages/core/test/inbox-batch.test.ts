import { assert, describe, it } from "@effect/vitest"
import { nextBatch } from "@vibest/core/runtime/batch"
import type { Actor } from "@vibest/schema/event"
import type { InboxRow } from "@vibest/schema/session"

const row = (id: number, sender: Actor): InboxRow => ({
  id,
  sender,
  recipient: null,
  text: String(id),
  status: "pending",
  delivery: "queue",
})

const agent = (session: string): Actor => ({ type: "session", sessionId: session })

describe("nextBatch", () => {
  it("takes every non-user message up to the first user message, whoever sent them", () => {
    const pending = [
      row(1, agent("ses_a")),
      row(2, { type: "vibest" }),
      row(3, agent("ses_b")),
      row(4, { type: "plugin", plugin: "watcher" }),
      row(5, { type: "user" }),
      row(6, agent("ses_a")),
    ]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [1, 2, 3, 4],
    )
  })

  it("takes user messages alone", () => {
    const pending = [row(1, { type: "user" }), row(2, { type: "user" }), row(3, { type: "vibest" })]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [1, 2],
    )
  })

  it("takes a steered message alone", () => {
    const pending = [
      { ...row(3, { type: "user" }), delivery: "steer" as const },
      row(1, { type: "user" }),
      row(2, { type: "user" }),
    ]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [3],
    )
  })

  it("takes a handoff alone, before the messages waiting behind it", () => {
    const pending = [
      { ...row(1, { type: "vibest" as const }), requestId: "handoff:1" },
      row(2, { type: "vibest" }),
      row(3, agent("ses_a")),
    ]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [1],
    )
  })

  it("ends a batch before a steered message, so a handoff notice taken first never carries it", () => {
    const pending = [
      row(1, { type: "vibest" }),
      { ...row(3, { type: "vibest" }), delivery: "steer" as const },
      row(2, agent("ses_a")),
    ]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [1],
    )
  })
})
