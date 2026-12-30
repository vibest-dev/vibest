import type { AttentionLink } from "@vibest/state/attention-links"
import { LOCAL, projectOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { describe, expect, it } from "vitest"

import { askKey } from "./attention-selection.ts"
import { AttentionState, listedForScope, neighborAfterRemoval } from "./attention-state.ts"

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

describe("AttentionState", () => {
  it("auto-selects the first question on the page and advances to the neighbor when answered", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20), ask("a3", "prj_1", 10)]

    const first = state.sync("page", true, items)
    expect(first && askKey(first)).toBe(`${LOCAL}:a1`)

    state.pickQuestion("page", `${LOCAL}:a2`, true)
    const afterRemove = state.sync("page", true, [items[0]!, items[2]!])
    expect(afterRemove && askKey(afterRemove)).toBe(`${LOCAL}:a3`)

    const afterLast = state.sync("page", true, [items[0]!])
    expect(afterLast && askKey(afterLast)).toBe(`${LOCAL}:a1`)
  })

  it("stays on Overview landing until a question is entered, then Escape unwinds flyout -> fold -> close -> back", () => {
    const state = new AttentionState()
    const items = [ask("a1", "prj_1", 30), ask("a2", "prj_1", 20)]

    expect(state.sync("overview:alpha", false, items)).toBeNull()
    expect(state.isInside("overview:alpha")).toBe(false)

    state.enterQuestion("overview:alpha", `${LOCAL}:a1`)
    expect(state.isInside("overview:alpha")).toBe(true)

    const linkA = docLink("artifacts/a.md", "a.md")
    const linkB = docLink("artifacts/b.md", "b.md")
    state.openTarget("overview:alpha", `${LOCAL}:a1`, { kind: "link", link: linkA })
    expect(state.stepLink("overview:alpha", [linkA, linkB], 1)).toEqual(linkB)
    expect(state.unfoldCard("overview:alpha")).toBe(true)
    state.toggleFlyout("overview:alpha")

    expect(state.handleEscape("overview:alpha", false)).toBe("flyout")
    expect(state.handleEscape("overview:alpha", false)).toBe("fold")
    expect(state.handleEscape("overview:alpha", false)).toBe("close")
    expect(state.handleEscape("overview:alpha", false)).toBe("back")
    expect(state.isInside("overview:alpha")).toBe(false)
    expect(state.handleEscape("overview:alpha", false)).toBeNull()
  })

  it("steps between questions and tracks the hold guard and transient confirmation", () => {
    const state = new AttentionState()
    const order = [`${LOCAL}:a1`, `${LOCAL}:a2`]

    state.pickQuestion("page", order[0]!, true)
    expect(state.stepQuestion("page", order, -1)).toBeNull()
    expect(state.stepQuestion("page", order, 1)).toBe(order[1])
    expect(state.stepQuestion("page", order, 1)).toBeNull()

    state.startHold(1000)
    expect(state.isHeld(1200)).toBe(true)
    expect(state.isHeld(1500)).toBe(false)

    state.setSaid("Sent", 1000)
    expect(state.activeSaid(2000)).toBe("Sent")
    expect(state.activeSaid(4000)).toBeNull()
  })
})
