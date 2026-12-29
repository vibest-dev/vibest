import { describe, expect, it } from "vitest"

import { type AgentDraft, type AskDraft, withDraft } from "./attention-drafts.ts"

describe("attention drafts", () => {
  it("adds, replaces, and deletes drafts by key", () => {
    const ask: AskDraft = { kind: "ask", data: { note: "ship" }, words: { f1: "ship" } }
    const agent: AgentDraft = { kind: "agent", words: { message: "use Bun" }, choices: { pick: ["a"] } }

    const first = withDraft({}, "k1", ask)

    expect(first).toEqual({ k1: ask })

    const both = withDraft(first, "k2", agent)

    expect(both).toEqual({ k1: ask, k2: agent })

    const removed = withDraft(both, "k1", null)

    expect(removed).toEqual({ k2: agent })
    expect(withDraft(removed, "missing", null)).toBe(removed)
  })
})
