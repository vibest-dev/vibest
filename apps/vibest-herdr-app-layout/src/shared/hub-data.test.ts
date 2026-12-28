import type { Attention } from "@vibest/schema/attention"
import { type Request, waiting } from "@vibest/state/asked"
import { sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it } from "vitest"

import { hubCounts, hubEvent, hubInventory, hubListed, NO_HUB, openRequests } from "./hub-data.ts"

const LOCAL = "00000000-0000-4000-8000-000000000001"
const MINI = "00000000-0000-4000-8000-000000000002"

const form: Request = { id: "r1", title: "Question", metadata: { kind: "question" }, fields: [], facts: [] }

const ask = (n: number, updatedAt: number): typeof Attention.Info.Encoded => ({
  attentionId: `att_${n.toString(16).padStart(12, "0")}FixtureFixture`,
  projectId: "prj_000000000001FixtureFixture",
  sessionId: null,
  issueId: null,
  summary: `ask ${n}`,
  ui: null,
  createdAt: 1,
  updatedAt,
  resolvedAt: null,
})

const event = <T extends string, D>(type: T, data: D, environmentId = LOCAL) => ({
  eventId: "evt_000000000001FixtureFixture",
  createdAt: 1,
  environmentId,
  type,
  data,
})

it("counts the open items and the agents that wait, each once", () => {
  const listed = hubListed(NO_HUB, LOCAL, { attention: [ask(1, 5)], automations: [] })
  const state = { ...emptyState(""), sessions: [sessionOf({ status: "blocked" })] }

  expect(hubCounts(listed, state).attention).toBe(2)
})

it("counts what waits in each project on each machine", () => {
  const there = { ...ask(2, 6), projectId: "prj_000000000002FixtureFixture" }
  const here = hubListed(NO_HUB, LOCAL, { attention: [ask(1, 5), ask(3, 7), there], automations: [] })
  const both = hubListed(here, MINI, { attention: [ask(4, 8)], automations: [] })

  expect(hubCounts(both, emptyState("")).projects).toEqual({
    [`${LOCAL}:prj_000000000001FixtureFixture`]: 2,
    [`${LOCAL}:prj_000000000002FixtureFixture`]: 1,
    [`${MINI}:prj_000000000001FixtureFixture`]: 1,
  })
})

it("counts each request beside the same session's open item, not the item itself twice", async () => {
  const agent = sessionOf({ needs: "answer", status: "working", activeAt: 2 })
  const { sessionId } = agent.session
  const state = { ...emptyState(""), sessions: [agent] }
  const requests = await openRequests(LOCAL, [agent.session], [], async () => [form])
  const listed = hubListed(NO_HUB, LOCAL, { attention: [{ ...ask(1, 5), sessionId }], automations: [], requests })
  const permission: Request = { id: "r2", title: "Check", action: "command", detail: "ls", facts: [], always: null }
  const opened = event("permission.asked", { sessionId, permission })
  const both = hubEvent(hubEvent(listed, opened), opened)

  expect(hubCounts(both, state).attention).toBe(3)
  expect(
    waiting(state, both.attention, both.requests).map((item) => ("agent" in item ? item.requestId : item.summary)),
  ).toEqual(["ask 1", "r1", "r2"])
  const one = hubEvent(both, event("permission.replied", { sessionId, requestId: "r2" }))
  expect(hubCounts(one, state).attention).toBe(2)
  const none = hubEvent(one, event("form.replied", { sessionId, formId: "r1" }))
  expect(hubCounts(none, state).attention).toBe(1)
  expect(hubCounts(none, { ...state, sessions: [{ ...agent, status: "blocked" }] }).attention).toBe(2)
})

it("keeps known requests on a failed reconnect and drops them only after a successful empty list", async () => {
  const agent = sessionOf({ needs: "answer" })
  const sessions = [agent.session]
  const known = await openRequests(LOCAL, sessions, [], async () => [form])
  const reconnecting = [sessionOf({ needs: null }).session]

  const failed = await openRequests(
    LOCAL,
    reconnecting,
    [],
    async () => {
      throw new Error("cannot read")
    },
    known,
  )

  expect(failed.map((ref) => ref.requestId)).toEqual(["r1"])
  expect(await openRequests(LOCAL, sessions, [], async (): Promise<[]> => [], failed)).toEqual([])
})

it("leaves a terminal-only row when an older server cannot list requests", async () => {
  const agent = sessionOf({ status: "blocked", needs: "answer" })

  const requests = await openRequests(LOCAL, [agent.session], [], async () => {
    throw new Error("not supported")
  })

  const rows = waiting({ ...emptyState(""), sessions: [agent] }, [], requests)
  expect(rows.map((item) => item.summary)).toEqual(["Waits for your answer"])
  expect(rows[0]).not.toHaveProperty("requestId")
})

it("a list read replaces only its own environment's rows and keeps attention newest first", () => {
  const listed = hubListed(NO_HUB, MINI, { attention: [ask(1, 5)], automations: [] })
  const both = hubListed(listed, LOCAL, { attention: [ask(2, 9)], automations: [] })
  const again = hubListed(both, LOCAL, { attention: [], automations: [] })

  expect(both.attention.map((a) => [a.environmentId, a.summary])).toEqual([
    [LOCAL, "ask 2"],
    [MINI, "ask 1"],
  ])
  expect(again.attention.map((a) => a.summary)).toEqual(["ask 1"])
})

it("an attention row moves an open item to the top and a resolved one leaves", () => {
  const hub = hubListed(NO_HUB, LOCAL, { attention: [ask(1, 5), ask(2, 4)], automations: [] })
  const changed = hubEvent(hub, event("attention.updated", { attention: ask(2, 8) }))
  const resolved = hubEvent(changed, event("attention.updated", { attention: { ...ask(2, 9), resolvedAt: 9 } }))

  expect(changed.attention.map((a) => a.summary)).toEqual(["ask 2", "ask 1"])
  expect(resolved.attention.map((a) => a.summary)).toEqual(["ask 1"])
})

it("keeps the rows of a disconnected environment and drops those of a removed one", () => {
  const hub = hubListed(hubListed(NO_HUB, MINI, { attention: [ask(1, 5)], automations: [] }), LOCAL, {
    attention: [ask(2, 4)],
    automations: [],
  })

  const mini = {
    environmentId: MINI,
    name: "mini",
    target: { type: "ssh", destination: "mini" },
    status: "unreachable",
  } as const

  const disconnected = hubInventory(hubEvent(hub, event("environment.updated", { environment: mini })), {
    environmentId: LOCAL,
    data: [mini],
  })

  const removed = hubInventory(hub, { environmentId: LOCAL, data: [] })

  expect(disconnected.attention.map((a) => a.summary)).toEqual(["ask 1", "ask 2"])
  expect(removed.attention.map((a) => a.summary)).toEqual(["ask 2"])
})
