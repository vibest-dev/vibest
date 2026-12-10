import { describe, expect, it } from "vitest"

import {
  addTurnReply,
  feedRows,
  FollowedReplies,
  liveSessionKeys,
  repliesPath,
  markRead,
  replyLine,
  replyTime,
  searchReplies,
  turnReplyOf,
} from "./turn-replies.ts"

const durable = { aggregateId: "ses_1", seq: 1, version: 1 }

const ended = (id: string, created: number, reply: string | undefined, type = "session.execution.succeeded") => ({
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

  it("keeps replies in time order without repeating one", () => {
    const first = turnReplyOf(ended("e1", 10, "one"))!
    const second = turnReplyOf(ended("e2", 20, "two"))!
    const both = addTurnReply(addTurnReply([second], first), first)

    expect(both.map((r) => r.id)).toEqual(["e1", "e2"])
  })

  it("remembers every reply marked read, however many a session has", () => {
    const loaded = Array.from({ length: 1000 }, (_each, at) => `e${at}`)

    expect(markRead(["e0"], loaded, loaded)).toEqual(loaded)
  })

  it("forgets the read marks of replies the session no longer has", () => {
    expect(markRead(["gone", "e1"], ["e2"], ["e1", "e2", "e3"])).toEqual(["e1", "e2"])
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
    expect(repliesPath("ses 1", 0)).toBe("/api/event?sessionId=ses%201&follow=true")
    expect(repliesPath("ses_1", 42)).toBe("/api/event?sessionId=ses_1&follow=true&after=42")
  })

  it("leaves only the latest reader live when a session is followed again after another", () => {
    const followed = new FollowedReplies()
    const first = followed.follow("a")!
    const other = followed.follow("b")!
    const again = followed.follow("a")!

    expect([first, other, again].map((run) => followed.isLive(run))).toEqual([false, false, true])
    expect(again.sessionId).toBe("a")
  })

  it("starts no second reader for the session it already follows, and none for no session", () => {
    const followed = new FollowedReplies()
    const first = followed.follow("a")!

    expect(followed.follow("a")).toBeNull()
    expect(followed.isLive(first)).toBe(true)
    expect(followed.follow(null)).toBeNull()
    expect(followed.isLive(first)).toBe(false)
  })

  it("takes replies only from the live reader, and remembers the last event it has seen", () => {
    const followed = new FollowedReplies()
    const stale = followed.follow("a")!

    followed.follow("b")

    const live = followed.follow("a")!

    expect(followed.take(stale, [ended("e1", 10, "old")])).toBe(false)
    expect(followed.replies).toEqual([])
    expect(followed.take(live, [{ ...ended("e2", 20, "new"), durable: { ...durable, seq: 7 } }])).toBe(true)
    expect(followed.replies.map((reply) => reply.id)).toEqual(["e2"])
    expect(followed.seq).toBe(7)
  })

  it("says the replies could not be read until the stream answers, and only for the live reader", () => {
    const followed = new FollowedReplies()
    const stale = followed.follow("a")!
    const live = followed.follow("b")!

    expect(followed.fail(stale)).toBe(false)
    expect(followed.failed).toBe(false)
    expect(followed.fail(live)).toBe(true)
    expect(followed.failed).toBe(true)
    expect(followed.take(live, [])).toBe(true)
    expect(followed.failed).toBe(false)
  })

  it("forgets a failure when another session is followed", () => {
    const followed = new FollowedReplies()

    followed.fail(followed.follow("a")!)
    followed.follow("b")

    expect(followed.failed).toBe(false)
  })

  it("drops what is kept for a session that no longer exists on a machine whose sessions are known", () => {
    const live = new Set(["local:ses_1", "mini:ses_2"])
    const loaded = new Set(["local", "mini"])

    expect(liveSessionKeys(["local:ses_1", "local:ses_gone", "mini:ses_2", "mini:ses_gone"], live, loaded)).toEqual([
      "local:ses_1",
      "mini:ses_2",
    ])
  })

  it("keeps everything for a machine whose sessions are not known right now", () => {
    expect(liveSessionKeys(["local:ses_1", "mini:ses_2"], new Set(), new Set())).toEqual(["local:ses_1", "mini:ses_2"])
    expect(liveSessionKeys(["local:ses_1", "mini:ses_2"], new Set(), new Set(["local"]))).toEqual(["mini:ses_2"])
  })
})
