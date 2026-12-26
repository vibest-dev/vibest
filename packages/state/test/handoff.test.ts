import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import { destination, handoffChoice, handoffWords } from "../src/handoff.ts"

const row = (provider: string, type: "api_key" | "none") => ({
  harness: "pi",
  provider,
  account: { type },
  limits: [],
  updatedAt: 1,
})

describe("handing a session off", () => {
  const pi = { id: "pi", availability: "available" } as const

  it("offers only the models of a signed-in provider", () => {
    const { to } = destination(pi, [row("a", "api_key"), row("b", "none")], 1)

    expect(to).toEqual({ harness: "pi", providers: ["a"] })

    expect(handoffChoice(to!, { modelId: "small", provider: "a" })).toEqual({
      harness: "pi",
      provider: "a",
      model: "small",
    })
    expect(handoffChoice(to!, { modelId: "small", provider: "b" })).toBeNull()
  })

  it("says why a program cannot take over", () => {
    expect(destination(pi, [row("a", "none")], 1)).toEqual({ to: null, why: "Not signed in" })
    expect(destination({ id: "pi", availability: "missing" }, [], 1).why).toBe("Not installed")
  })

  it("says a turn that has not ended is cut off", () => {
    const open = { executionId: 1, outcome: null, summary: "", endedAt: null }
    const ended = { ...open, outcome: "completed" as const, endedAt: 1 }

    expect(handoffWords(sessionOf({ execution: open }), "Pi")).toContain("cut off the current turn")
    expect(handoffWords(sessionOf({ execution: ended }), "Pi")).not.toContain("cut off")
  })

  it("warns that a top session's program is stopped first", () => {
    expect(handoffWords(sessionOf({}), "Pi")).toContain("stopped first")
    expect(handoffWords(sessionOf({ parentSessionId: "ses_0" }), "Pi")).not.toContain("stopped first")
  })
})
