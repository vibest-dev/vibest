import { expect, test } from "bun:test"

import { EventView } from "../src/world/event-view.ts"

const environmentId = "00000000-0000-4000-8000-000000000001"
const peer = "00000000-0000-4000-8000-000000000002"
const session = { environmentId, sessionId: "s1", projectId: "p1" }
const connected = { type: "server.connected", environmentId }

const status = (value: string, finishedTurns = 0, source = environmentId) => ({
  type: "session.status",
  environmentId: source,
  data: { status: { environmentId: source, sessionId: "s1", status: value, finishedTurns } },
})

test("an event that arrives while the list read is in flight is applied after the list's answer", () => {
  const view = new EventView(environmentId)
  const read = view.arrive(connected)

  expect(read).toBe(1)
  expect(view.arrive(status("unseen_turn", 1))).toBeNull()
  expect(view.statuses.size).toBe(0)

  view.answer(read!, { sessions: [session], statuses: [status("working").data.status] })

  expect(view.statuses.get("s1")).toEqual({ environmentId, sessionId: "s1", status: "unseen_turn", finishedTurns: 1 })
  expect(view.sessions.get("s1")).toEqual(session)
})

test("a replaced read and another environment's rows and events cannot overwrite the local view", () => {
  const view = new EventView(environmentId)
  const stale = view.arrive(connected)!
  const fresh = view.arrive(connected)!

  expect(view.arrive({ ...connected, environmentId: peer })).toBeNull()
  view.arrive(status("idle", 0, peer))
  view.answer(stale, { sessions: [session], statuses: [] })

  expect(view.sessions.size).toBe(0)

  view.answer(fresh, { sessions: [session, { ...session, environmentId: peer, projectId: "p2" }], statuses: [] })
  expect(view.sessions.get("s1")).toEqual(session)
  expect(view.statuses.size).toBe(0)
  view.arrive(status("working"))
  const removed = { type: "session.removed", environmentId, data: { sessionId: "s1" } }
  view.arrive({ ...removed, environmentId: peer })
  expect(view.sessions.size).toBe(1)
  expect(view.statuses.get("s1")).toEqual({ environmentId, sessionId: "s1", status: "working", finishedTurns: 0 })
  view.arrive(removed)

  expect(view.sessions.size).toBe(0)
  expect(view.statuses.size).toBe(0)
})
