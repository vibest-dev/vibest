import { describe, expect, it } from "vitest"

import {
  addTurnReply,
  feedRows,
  repliesPath,
  markRead,
  replyLine,
  replyTime,
  searchReplies,
  turnReplyOf,
} from "./turn-replies.ts"

const durable = { aggregateId: "ses_1", seq: 1, version: 1 }

const ended = (id: string, created: number, reply: string | undefined, type = "session.execution.succeeded") => ({
  id,
  type,
  created,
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
      turnReplyOf({ id: "e5", type: "session.inbox.enqueued", created: 14, durable, data: { reply: "no" } }),
    ).toBeNull()
  })

  it("keeps replies in time order without repeating one, and remembers which were read", () => {
    const first = turnReplyOf(ended("e1", 10, "one"))!
    const second = turnReplyOf(ended("e2", 20, "two"))!
    const both = addTurnReply(addTurnReply([second], first), first)

    expect(both.map((r) => r.id)).toEqual(["e1", "e2"])
    expect(markRead(["e1"], ["e1", "e2"])).toEqual(["e1", "e2"])
  })

  it("gathers each run of read replies into one row, whatever is opened inside it", () => {
    const replies = ["e1", "e2", "e3", "e4", "e5"].map((id, at) => turnReplyOf(ended(id, at, id))!)
    const rows = feedRows(replies, new Set(["e1", "e2", "e3", "e5"]), new Set(["e1"]))

    expect(rows.map((row) => (row.kind === "read" ? row.replies.map((r) => r.id).join("+") : row.reply.id))).toEqual([
      "e1+e2+e3",
      "e4",
      "e5",
    ])
    expect(rows[0]).toMatchObject({ kind: "read", key: "e1", open: true })
    expect(rows[1]).toMatchObject({ kind: "reply", read: false })
    expect(rows[2]).toMatchObject({ kind: "reply", read: true })
  })

  it("finds the replies that hold the searched text, and the line of each that holds it", () => {
    const replies = [
      { id: "e1", created: 1, reply: "Done.\n\nBranch `feat/farewell` is ready." },
      { id: "e2", created: 2, reply: "Nothing pending." },
    ]

    expect(searchReplies(replies, " FAREWELL ").map((reply) => reply.id)).toEqual(["e1"])
    expect(searchReplies(replies, "  ").map((reply) => reply.id)).toEqual(["e1", "e2"])
    expect(replyLine(replies[0]?.reply ?? "", "farewell")).toBe("Branch feat/farewell is ready.")
    expect(replyLine(replies[0]?.reply ?? "", "")).toBe("Done.")
  })

  it("tells how long ago a reply came within a day, and its date and time after that", () => {
    const now = new Date(2026, 11, 7, 20, 0).getTime()

    expect(replyTime(now - 20_000, now)).toBe("now")
    expect(replyTime(now - 5 * 60_000, now)).toBe("5m")
    expect(replyTime(now - 23 * 60 * 60_000, now)).toBe("23h")
    expect(replyTime(new Date(2026, 11, 6, 9, 5).getTime(), now)).toBe("12-06 09:05")
    expect(replyTime(new Date(2025, 2, 4, 18, 30).getTime(), now)).toBe("2025-03-04 18:30")
  })

  it("asks for a session's whole history first, and only what came after the last event it has seen on a reconnect", () => {
    expect(repliesPath("ses 1", 0)).toBe("/api/event?session=ses%201&follow=true")
    expect(repliesPath("ses_1", 42)).toBe("/api/event?session=ses_1&follow=true&after=42")
  })
})
