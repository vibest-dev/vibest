import type { AgentQuestion } from "@vibest/state/asked"
import type { AttentionLink } from "@vibest/state/attention-links"
import { LOCAL, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { describe, expect, it } from "vitest"

import { askKey } from "./attention-selection.ts"
import { AttentionState, listedForScope, neighborAfterRemoval, showsSidebarList } from "./attention-state.ts"

const agentAsk = (sessionId: string, requestId?: string, updatedAt = 100): AgentQuestion => ({
  agent: sessionOf({ sessionId, environmentId: LOCAL, projectId: "prj_1" }),
  ...(requestId !== undefined && { requestId }),
  environmentId: LOCAL,
  projectId: "prj_1",
  updatedAt,
  summary: requestId ? `Allow ${requestId}` : "Waits for your answer",
  facts: [],
  more: null,
})

const ask = (attentionId: string, projectId = "prj_1", updatedAt = 100): VibestAttention => ({
  attentionId,
  environmentId: LOCAL,
  projectId,
  sessionId: "ses_1",
  issueId: null,
  summary: `Review ${attentionId}`,
  ui: null,
  createdAt: updatedAt,
  updatedAt,
  resolvedAt: null,
})

const group = (key: string, projectId: string): ProjectGroup => ({
  key,
  label: key,
  name: key,
  machine: null,
  members: [
    {
      environmentId: LOCAL,
      machine: null,
      label: null,
      project: projectOf({ projectId, environmentId: LOCAL, directory: `/work/${key}` }),
    },
  ],
  sessions: [],
  tops: [],
})

const docLink = (target: string, name: string): AttentionLink => ({ kind: "document", target, name })

describe("neighborAfterRemoval", () => {
  it("picks the next item, then the previous item, then the first", () => {
    expect(neighborAfterRemoval(["a", "b", "c"], ["a", "c"], "b")).toBe("c")
    expect(neighborAfterRemoval(["a", "b", "c"], ["a", "b"], "c")).toBe("b")
    expect(neighborAfterRemoval(["a", "b"], ["x"], "b")).toBe("x")
    expect(neighborAfterRemoval(["a"], [], "a")).toBeNull()
  })
})

describe("listedForScope", () => {
  it("groups page items by project in newest-first order and filters project scopes", () => {
    const groups = [group("alpha", "prj_a"), group("beta", "prj_b")]
    const items = [ask("a1", "prj_a", 10), ask("b1", "prj_b", 30), ask("a2", "prj_a", 20)]

    expect(listedForScope(null, items, groups).map((each) => ("agent" in each ? "" : each.attentionId))).toEqual([
      "b1",
      "a2",
      "a1",
    ])
    expect(listedForScope("alpha", items, groups).map((each) => ("agent" in each ? "" : each.attentionId))).toEqual([
      "a2",
      "a1",
    ])
  })
})

describe("showsSidebarList", () => {
  it("shows a list beside only on the all-projects page from 860 wide, never inside a project", () => {
    expect(showsSidebarList(false, 580)).toBe(false)
    expect(showsSidebarList(false, 1400)).toBe(false)
    expect(showsSidebarList(true, 859)).toBe(false)
    expect(showsSidebarList(true, 860)).toBe(true)
    expect(showsSidebarList(true, 1400)).toBe(true)
  })
})

describe("AttentionState", () => {
  it("auto-selects the first question and advances to the neighbor when answered", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20), ask("a3", "prj_1", 10)]

    const first = state.sync("page", items)
    expect(first && askKey(first)).toBe(`${LOCAL}:a1`)

    state.pickQuestion("page", `${LOCAL}:a2`, true)
    const afterRemove = state.sync("page", [items[0]!, items[2]!])
    expect(afterRemove && askKey(afterRemove)).toBe(`${LOCAL}:a3`)

    const afterLast = state.sync("page", [items[0]!])
    expect(afterLast && askKey(afterLast)).toBe(`${LOCAL}:a1`)

    expect(state.sync("page", [])).toBeNull()
  })

  it("unwinds Escape as flyout -> fold -> close -> nothing, staying on the question", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20)]

    const shown = state.sync("project:alpha", items)
    expect(shown && askKey(shown)).toBe(`${LOCAL}:a1`)

    const linkA = docLink("artifacts/a.md", "a.md")
    const linkB = docLink("artifacts/b.md", "b.md")
    state.openTarget("project:alpha", `${LOCAL}:a1`, { kind: "link", link: linkA })
    expect(state.stepLink("project:alpha", [linkA, linkB], 1)).toEqual(linkB)
    expect(state.unfoldCard("project:alpha")).toBe(true)
    state.toggleFlyout("project:alpha")

    expect(state.handleEscape("project:alpha")).toBe("flyout")
    expect(state.handleEscape("project:alpha")).toBe("fold")
    expect(state.handleEscape("project:alpha")).toBe("close")
    expect(state.handleEscape("project:alpha")).toBeNull()
    expect(state.peek("project:alpha")?.selected).toBe(`${LOCAL}:a1`)
  })

  it("has no list to close once a single question is left", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20)]

    state.sync("project:alpha", items)
    state.toggleFlyout("project:alpha")
    state.sync("project:alpha", [items[0]!])

    expect(state.handleEscape("project:alpha")).toBeNull()
  })

  it("restores a saved question pair after restart, including an agent question with a new request id, and resets on clearScope", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20), agentAsk("ses_agent", "req_99", 10)]

    expect(state.sync("project:alpha", [], [LOCAL, "a2"])).toBeNull()
    const restored = state.sync("project:alpha", items, [LOCAL, "a2"])
    expect(restored && askKey(restored)).toBe(`${LOCAL}:a2`)

    expect(state.clearScope("project:alpha")).toBe(true)
    const restoredAgent = state.sync("project:alpha", items, [LOCAL, "ses_agent"])
    expect(restoredAgent && askKey(restoredAgent)).toBe(`${LOCAL}:ses_agent:req_99`)

    expect(state.clearScope("project:alpha")).toBe(true)
    const fresh = state.sync("project:alpha", items)
    expect(fresh && askKey(fresh)).toBe(`${LOCAL}:a1`)
  })

  it("steps between questions and tracks the hold guard", () => {
    const state = new AttentionState()
    const order = [`${LOCAL}:a1`, `${LOCAL}:a2`]

    state.pickQuestion("page", order[0]!, true)
    expect(state.stepQuestion("page", order, -1)).toBeNull()
    expect(state.stepQuestion("page", order, 1)).toBe(order[1])
    expect(state.stepQuestion("page", order, 1)).toBeNull()

    state.startHold(1000)
    expect(state.isHeld(1200)).toBe(true)
    expect(state.isHeld(1500)).toBe(false)
  })

  it("marks a closed question as seen only when its body is shown, not while folded over an open thing", () => {
    const state = new AttentionState()
    const a1 = ask("a1", "prj_1", 30)
    const a2 = ask("a2", "prj_1", 20)
    const k1 = askKey(a1)
    const k2 = askKey(a2)

    state.sync("page", [a1, a2])
    state.openTarget("page", k1, { kind: "link", link: docLink("artifacts/a.md", "a.md") })

    expect(state.isBodyVisible("page")).toBe(false)
    expect(state.trackClosed("page", k1, true)).toBeNull()
    expect(state.seenClosed).toBeNull()

    state.pickQuestion("page", k2, true)
    expect(state.forgetSeenClosed(k2)).toBeNull()

    state.pickQuestion("page", k1, true)
    state.openTarget("page", k1, { kind: "link", link: docLink("artifacts/a.md", "a.md") })
    state.unfoldCard("page")

    expect(state.isBodyVisible("page")).toBe(true)
    expect(state.trackClosed("page", k1, true)).toBeNull()
    expect(state.seenClosed).toBe(k1)

    state.pickQuestion("page", k2, true)
    expect(state.forgetSeenClosed(k2)).toBe(k1)
    expect(state.seenClosed).toBeNull()
  })

  it("blocks double-presses across the answer area for 500ms from the first press and refreshes on completion", () => {
    const state = new AttentionState()

    expect(state.beginAnswer(1000)).toBe(true)
    expect(state.isHeld(1000)).toBe(true)
    expect(state.isHeld(1200)).toBe(true)
    expect(state.beginAnswer(1200)).toBe(false)

    state.startHold(1250)
    expect(state.isHeld(1600)).toBe(true)
    expect(state.beginAnswer(1600)).toBe(false)

    expect(state.isHeld(1750)).toBe(false)
    expect(state.beginAnswer(1750)).toBe(true)

    expect(state.isHeld(2000)).toBe(true)
    state.startHold(1000)
    expect(state.isHeld(2249)).toBe(true)
    expect(state.beginAnswer(2249)).toBe(false)
    expect(state.isHeld(2250)).toBe(false)
    expect(state.beginAnswer(2250)).toBe(true)
  })

  it("keeps an agent question chosen before its request was read once the request id arrives", () => {
    const state = new AttentionState()
    const top = ask("a1", "prj_1", 50)
    const unread = agentAsk("ses_agent", undefined, 40)
    const loaded = agentAsk("ses_agent", "req_42", 40)

    state.sync("page", [top, unread])
    state.pickQuestion("page", askKey(unread), true)
    expect(state.peek("page")?.selected).toBe(`${LOCAL}:ses_agent:`)

    const afterRead = state.sync("page", [top, loaded])
    expect(afterRead && askKey(afterRead)).toBe(`${LOCAL}:ses_agent:req_42`)
    expect(state.peek("page")?.selected).toBe(`${LOCAL}:ses_agent:req_42`)

    state.pickQuestion("project:alpha", askKey(unread), true)
    const projectAfterRead = state.sync("project:alpha", [top, loaded])
    expect(projectAfterRead && askKey(projectAfterRead)).toBe(`${LOCAL}:ses_agent:req_42`)
  })
})
