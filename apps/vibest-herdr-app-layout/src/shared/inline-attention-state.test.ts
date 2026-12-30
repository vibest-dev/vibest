import type { VibestAttention } from "@vibest/state/project-focus"
import { describe, expect, it } from "vitest"

import { askKey } from "./attention-selection.ts"
import { HeadingPressTracker, InlineAttentionState } from "./inline-attention-state.ts"
import { KeptDrafts } from "./kept-drafts.ts"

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

describe("InlineAttentionState", () => {
  it("keeps rows folded by default, unfolds one at a time, and folds again on second click", () => {
    const state = new InlineAttentionState()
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

  it("leaves the remaining items folded after answering so nothing unfolds by itself", () => {
    const state = new InlineAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)

    state.toggle("proj", keyA)
    state.answered("proj", keyA)
    expect(state.syncVisible("proj", [b], () => false)).toEqual({ openKey: null, forgotten: null })
  })

  it("remembers a closed-elsewhere item while unfolded and forgets it when folded or switched away", () => {
    const state = new InlineAttentionState()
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

  it("shows a draft closed while away on another page until the person sees the closing and leaves", () => {
    const state = new InlineAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)
    const drafts = new KeptDrafts((key) => key === keyA)

    state.toggle("page", keyA)
    drafts.unlisted([a])
    expect(state.syncVisible("page", [a], () => false)).toEqual({ openKey: keyA, forgotten: null })
    expect(state.leave()).toBeNull()

    const kept = drafts.unlisted([b])
    const items = [...kept, b]

    expect(state.syncVisible("page", items, (item) => kept.includes(item))).toEqual({
      openKey: keyA,
      forgotten: null,
    })

    const forgotten = state.leave()

    expect(forgotten).toBe(keyA)
    drafts.forget(forgotten!)

    const after = [...drafts.unlisted([b]), b]

    expect(state.syncVisible("page", after, () => false)).toEqual({ openKey: null, forgotten: null })
  })

  it("keeps a draft whose computer is away across leaving and returning without marking it closed", () => {
    const state = new InlineAttentionState()
    const a = ask("att_1")
    const b = ask("att_2")
    const keyA = askKey(a)
    const drafts = new KeptDrafts((key) => key === keyA)

    state.toggle("page", keyA)
    drafts.unlisted([a])
    expect(state.syncVisible("page", [a], () => false)).toEqual({ openKey: keyA, forgotten: null })

    const awayItems = [...drafts.unlisted([b]), b]

    expect(state.syncVisible("page", awayItems, () => false)).toEqual({ openKey: keyA, forgotten: null })
    expect(state.leave()).toBeNull()
    expect(state.syncVisible("page", awayItems, () => false)).toEqual({ openKey: keyA, forgotten: null })

    const backItems = [...drafts.unlisted([b, a]), b, a]

    expect(state.syncVisible("page", backItems, () => false)).toEqual({ openKey: keyA, forgotten: null })
  })

  it("walks rows with arrow, home, end, and escape keys without unfolding past the ends", () => {
    const state = new InlineAttentionState()
    const order = ["env_local:att_1", "env_local:att_2", "env_local:att_3"]

    expect(state.step("overview", order, "down", false)).toEqual({ target: null, forgotten: null })
    expect(state.step("page", order, "down", true)).toEqual({ target: order[0], forgotten: null })
    expect(state.step("page", order, "up", true)).toEqual({ target: null, forgotten: null })
    expect(state.step("page", order, "down", true)).toEqual({ target: order[1], forgotten: null })
    expect(state.step("page", order, "end", true)).toEqual({ target: order[2], forgotten: null })
    expect(state.step("page", order, "down", true)).toEqual({ target: null, forgotten: null })
    expect(state.step("page", order, "home", true)).toEqual({ target: order[0], forgotten: null })

    state.toggle("page", order[1]!)
    state.fold("page")
    expect(state.openKey("page")).toBeNull()
    expect(state.anchorKey("page")).toBe(order[1])
    expect(state.step("page", order, "down", false)).toEqual({ target: order[2], forgotten: null })
  })

  it("scrolls to the section heading or item, re-scrolling once an A2UI form finishes loading", () => {
    const state = new InlineAttentionState()
    const cards = new Map([["env_local:att_1", 4]])

    state.requestSection()
    expect(state.takeScrollIndex(3, cards, () => false)).toBe(3)
    expect(state.takeScrollIndex(3, cards, () => false)).toBeNull()

    state.toggle("proj", "env_local:att_1")
    expect(state.takeScrollIndex(3, cards, () => true)).toBe(4)
    expect(state.takeScrollIndex(3, cards, () => true)).toBeNull()
    expect(state.takeScrollIndex(3, cards, () => false)).toBe(4)
    expect(state.takeScrollIndex(3, cards, () => false)).toBeNull()

    state.reveal("proj")
    expect(state.takeScrollIndex(3, cards, () => false)).toBe(4)
    expect(state.takeScrollIndex(3, cards, () => false)).toBeNull()
  })
})

describe("HeadingPressTracker", () => {
  it("folds on a plain click or keyboard activation and keeps open after a drag or text selection", () => {
    const tracker = new HeadingPressTracker()

    tracker.start("k1", 100, 40, 1)
    tracker.release("k1", 101, 40, 1)
    expect(tracker.takeFold("k1", 1)).toBe(true)

    tracker.start("k1", 100, 40, 1)
    tracker.move("k1", 125, 40)
    tracker.release("k1", 130, 40, 1)
    expect(tracker.takeFold("k1", 1)).toBe(false)

    tracker.start("k1", 100, 40, 1)
    tracker.selected("k1")
    tracker.release("k1", 102, 40, 1)
    expect(tracker.takeFold("k1", 1)).toBe(false)

    tracker.start("k1", 100, 40, 2)
    tracker.release("k1", 100, 40, 2)
    expect(tracker.takeFold("k1", 2)).toBe(false)

    expect(tracker.takeFold("k1", 0)).toBe(true)

    tracker.start("k1", 100, 40, 1)
    tracker.release("k1", 100, 40, 1)
    expect(tracker.takeFold("k1", 1)).toBe(true)
  })
})
