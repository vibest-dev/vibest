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
  it("takes user messages from anywhere in the queue first, then limits the others across senders", () => {
    const pending = [
      row(1, agent("ses_aaaaaaaaaaaa0000000000000A")),
      row(2, { type: "vibest" }),
      row(3, agent("ses_bbbbbbbbbbbb0000000000000B")),
      row(4, { type: "plugin", plugin: "watcher" }),
      row(5, { type: "user" }),
      row(6, agent("ses_aaaaaaaaaaaa0000000000000A")),
      row(7, { type: "user" }),
    ] as const

    const others = pending.filter((r) => r.sender.type !== "user")
    assert.deepStrictEqual(nextBatch(pending, 1), { rows: [pending[4], pending[6]], remaining: 5 })
    assert.deepStrictEqual(nextBatch(others, 3), { rows: others.slice(0, 3), remaining: 2 })
    assert.deepStrictEqual(nextBatch(others, 6), { rows: others, remaining: 0 })
    assert.deepStrictEqual(nextBatch([], 3), { rows: [], remaining: 0 })
  })

  it("takes user messages together without a limit, including a steer", () => {
    const pending = [
      { ...row(3, { type: "user" }), delivery: "steer" as const },
      row(1, { type: "user" }),
      row(2, { type: "user" }),
      row(4, { type: "vibest" }),
    ]

    assert.deepStrictEqual(nextBatch(pending, 1), { rows: pending.slice(0, 3), remaining: 1 })
  })

  it("takes all steers before the allotted queued messages", () => {
    const pending = [
      { ...row(3, { type: "vibest" }), delivery: "steer" as const },
      { ...row(4, { type: "vibest" }), delivery: "steer" as const },
      row(1, { type: "vibest" }),
      row(2, { type: "vibest" }),
    ]

    assert.deepStrictEqual(nextBatch(pending, 1), { rows: pending.slice(0, 3), remaining: 1 })
    assert.deepStrictEqual(nextBatch([...pending, row(5, { type: "user" })], 1), {
      rows: pending.slice(0, 2),
      remaining: 2,
    })
  })

  it("keeps ordinary messages with handoff-shaped retry tokens in the same batch", () => {
    const pending = [
      row(1, { type: "vibest" }),
      { ...row(2, agent("ses_aaaaaaaaaaaa0000000000000A")), requestId: "handoff:1" },
    ]

    assert.deepStrictEqual(nextBatch(pending, 3), { rows: pending, remaining: 0 })
  })

  it("takes a handoff alone, before the messages waiting behind it", () => {
    const pending = [
      { ...row(1, { type: "vibest" as const }), handoff: true },
      row(2, { type: "vibest" }),
      row(3, agent("ses_aaaaaaaaaaaa0000000000000A")),
    ] as const

    assert.deepStrictEqual(nextBatch(pending, 3), { rows: [pending[0]], remaining: 2 })
  })

  it("takes a command alone, and what the person wrote before it first", () => {
    const first = row(1, { type: "user" })
    const command = { ...row(2, { type: "user" }), command: { name: "review", text: "" } }
    const last = row(3, { type: "user" })

    assert.deepStrictEqual(nextBatch([first, command, last], 3), { rows: [first], remaining: 0 })
    assert.deepStrictEqual(nextBatch([command, last], 3), { rows: [command], remaining: 0 })
  })

  it("keeps a person's chat message separate from a user-owned automation message", () => {
    const chat = { ...row(1, { type: "user" }), requestId: "desktop-1-1" }
    const automation = { ...row(2, { type: "user" }), requestId: "aut:auto_1:1" }

    assert.deepStrictEqual(nextBatch([chat, automation], 3), { rows: [chat], remaining: 0 })
    assert.deepStrictEqual(nextBatch([automation, chat], 3), { rows: [automation], remaining: 0 })
  })
})
