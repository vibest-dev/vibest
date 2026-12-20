import { describe, expect, it } from "vitest"

import { turnReplyOf } from "../src/turn-replies.ts"

const durable = { aggregateId: "ses_1", seq: 1, version: 1 }

const ended = (id: string, created: number, reply: string | undefined, type = "session.execution.completed") => ({
  eventId: id,
  type,
  createdAt: created,
  durable,
  data: { sessionId: "ses_1", executionId: 1, reply },
})

describe("turn replies", () => {
  it("takes one reply from each ended turn, and nothing from other events or an empty reply", () => {
    expect(turnReplyOf(ended("e1", 10, "Done."))).toEqual({
      id: "e1",
      created: 10,
      reply: "Done.",
    })
    expect(turnReplyOf(ended("e2", 11, "Stopped.", "session.execution.interrupted"))?.reply).toBe("Stopped.")
    expect(turnReplyOf(ended("e3", 12, undefined))).toBeNull()
    expect(turnReplyOf(ended("e4", 13, "   "))).toBeNull()
    expect(
      turnReplyOf({ eventId: "e5", type: "session.inbox.enqueued", createdAt: 14, durable, data: { reply: "no" } }),
    ).toBeNull()
  })
})
