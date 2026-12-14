import { assert, describe, it } from "@effect/vitest"
import { nextBatch } from "@vibest/core/runtime/batch"
import { Environment } from "@vibest/schema/environment"
import type { Actor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import type { InboxRow } from "@vibest/schema/session"

const row = (id: number, sender: Actor): InboxRow => ({
  id,
  sender,
  recipient: null,
  text: String(id),
  status: "pending",
  delivery: "queue",
})

const agent = (session: string): Actor => ({
  type: "session",
  environmentId: Environment.Id.make("11111111-1111-4111-8111-111111111111"),
  sessionId: SessionId.make(session),
})

describe("nextBatch", () => {
  it("takes every non-user message up to the first user message, whoever sent them", () => {
    const pending = [
      row(1, agent("ses_aaaaaaaaaaaa0000000000000A")),
      row(2, { type: "vibest" }),
      row(3, agent("ses_bbbbbbbbbbbb0000000000000B")),
      row(4, { type: "plugin", plugin: "watcher" }),
      row(5, { type: "user" }),
      row(6, agent("ses_aaaaaaaaaaaa0000000000000A")),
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

  it("keeps ordinary messages with handoff-shaped retry tokens in the same batch", () => {
    const pending = [
      row(1, { type: "vibest" }),
      { ...row(2, agent("ses_aaaaaaaaaaaa0000000000000A")), requestId: "handoff:1" },
    ]

    assert.deepStrictEqual(nextBatch(pending), pending)
  })

  it("takes a handoff alone, before the messages waiting behind it", () => {
    const pending = [
      { ...row(1, { type: "vibest" as const }), handoff: true },
      row(2, { type: "vibest" }),
      row(3, agent("ses_aaaaaaaaaaaa0000000000000A")),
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
      row(2, agent("ses_aaaaaaaaaaaa0000000000000A")),
    ]

    assert.deepStrictEqual(
      nextBatch(pending).map((r) => r.id),
      [1],
    )
  })
})
