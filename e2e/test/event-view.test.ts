import { expect, test } from "bun:test"

import { EventView } from "../src/world/event-view.ts"

const session = { sessionId: "s1", projectId: "p1" }

const status = (value: string, finishedTurns = 0) => ({
  type: "session.status",
  data: { status: { sessionId: "s1", status: value, finishedTurns } },
})

test("an event that arrives while the list read is in flight is applied after the list's answer", () => {
  const view = new EventView()
  const read = view.arrive({ type: "server.connected" })

  expect(read).toBe(1)
  expect(view.arrive(status("unseen_turn", 1))).toBeNull()
  expect(view.statuses.size).toBe(0)

  view.answer(read!, { sessions: [session], statuses: [{ sessionId: "s1", status: "working", finishedTurns: 0 }] })

  expect(view.statuses.get("s1")).toEqual({ sessionId: "s1", status: "unseen_turn", finishedTurns: 1 })
  expect(view.sessions.get("s1")).toEqual(session)
})

test("a read that a reconnect replaced is ignored, and another machine's events are not held or applied", () => {
  const view = new EventView()
  const stale = view.arrive({ type: "server.connected" })!
  const fresh = view.arrive({ type: "server.connected" })!

  expect(view.arrive({ type: "server.connected", machine: "mb" })).toBeNull()
  view.arrive({ ...status("idle"), machine: "mb" })
  view.answer(stale, { sessions: [session], statuses: [] })

  expect(view.sessions.size).toBe(0)

  view.answer(fresh, { sessions: [session], statuses: [] })
  view.arrive({ type: "session.removed", data: { sessionId: "s1" } })

  expect(view.sessions.size).toBe(0)
  expect(view.statuses.size).toBe(0)
})
