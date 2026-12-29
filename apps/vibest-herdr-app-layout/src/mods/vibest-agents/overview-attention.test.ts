import type { VibestAttention } from "@vibest/state/project-focus"
import { describe, expect, it } from "vitest"

import { askKey } from "../../shared/attention-selection.ts"
import { OverviewAttentionState } from "./overview-attention-state.ts"

const ask = (attentionId: string): VibestAttention => ({
  attentionId,
  environmentId: "env_local",
  projectId: "prj_1",
  sessionId: "ses_1",
  issueId: null,
  summary: `Review ${attentionId}`,
  ui: { type: "a2ui", source: "" },
  createdAt: 1,
  updatedAt: 2,
  resolvedAt: null,
})

describe("OverviewAttentionState", () => {
  it("keeps cards folded by default, unfolds one at a time, and folds again on second click", () => {
    const state = new OverviewAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)
    const keyB = askKey(b)

    expect(state.syncVisible("proj", [a, b], () => false)).toEqual({ openKey: null, forgotten: null })

    state.toggle("proj", keyA)
    expect(state.syncVisible("proj", [a, b], () => false)).toEqual({ openKey: keyA, forgotten: null })

    state.toggle("proj", keyB)
    expect(state.syncVisible("proj", [a, b], () => false)).toEqual({ openKey: keyB, forgotten: null })

    state.toggle("proj", keyB)
    expect(state.syncVisible("proj", [a, b], () => false)).toEqual({ openKey: null, forgotten: null })
  })

  it("leaves the remaining items folded after answering so nothing jumps under the pointer", () => {
    const state = new OverviewAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)

    state.toggle("proj", keyA)
    state.answered("proj", keyA)
    expect(state.syncVisible("proj", [b], () => false)).toEqual({ openKey: null, forgotten: null })
  })

  it("remembers a closed-elsewhere item while unfolded and forgets it when folded or switched away", () => {
    const state = new OverviewAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)
    const keyB = askKey(b)

    state.toggle("proj", keyA)
    expect(state.syncVisible("proj", [a, b], (item) => askKey(item) === keyA)).toEqual({
      openKey: keyA,
      forgotten: null,
    })

    expect(state.toggle("proj", keyB)).toBe(keyA)
    expect(state.openKey("proj")).toBe(keyB)
  })

  it("scrolls to the section heading or item, re-scrolling once an A2UI form finishes loading", () => {
    const state = new OverviewAttentionState()
    const cards = new Map([["env_local:att_1", 4]])

    state.requestSection()
    expect(state.takeScrollIndex(3, cards, () => false)).toBe(3)
    expect(state.takeScrollIndex(3, cards, () => false)).toBeNull()

    state.requestItem("proj", "env_local:att_1")
    expect(state.takeScrollIndex(3, cards, () => true)).toBe(4)
    expect(state.takeScrollIndex(3, cards, () => true)).toBeNull()
    expect(state.takeScrollIndex(3, cards, () => false)).toBe(4)
    expect(state.takeScrollIndex(3, cards, () => false)).toBeNull()
  })
})
