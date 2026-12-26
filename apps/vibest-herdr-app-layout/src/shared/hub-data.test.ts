import type { Attention } from "@vibest/schema/attention"
import { sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it } from "vitest"

import { hubCounts, hubEvent, hubInventory, hubListed, NO_HUB } from "./hub-data.ts"

const LOCAL = "00000000-0000-4000-8000-000000000001"
const MINI = "00000000-0000-4000-8000-000000000002"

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
