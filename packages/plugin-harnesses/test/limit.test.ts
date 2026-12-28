import { assert, describe, it } from "@effect/vitest"

import { agyLimit, opencodeLimit, piLimit } from "../src/limit.ts"

describe("a usage limit, as each program words it", () => {
  it("is recognised in Pi's and agy's errors, and a paid one never resets", () => {
    assert.deepStrictEqual(piLimit("429: Too Many Requests"), {})
    assert.deepStrictEqual(piLimit("OpenAI API error (429): slow down"), {})
    assert.deepStrictEqual(piLimit("429 Monthly Google AI Ultra allowance reached (resets in 5h 18m)."), {})
    assert.deepStrictEqual(piLimit("429: insufficient_quota"), { resetAt: null })
    assert.isUndefined(piLimit("500: overloaded"))
    assert.deepStrictEqual(agyLimit("RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 4m42s."), {})
    assert.deepStrictEqual(agyLimit("Error 429, Message: Resource has been exhausted"), {})
    assert.deepStrictEqual(agyLimit("You have exhausted your quota on this model."), {})
    assert.isUndefined(agyLimit("Your organization's prepaid balance is insufficient."))
  })

  it("is recognised by OpenCode's kind, with its own time", () => {
    assert.deepStrictEqual(opencodeLimit("provider.go-limit: usage limit reached", { resetAt: 5 }), { resetAt: 5 })
    assert.deepStrictEqual(opencodeLimit("provider.quota: quota exceeded", {}), {})
    assert.deepStrictEqual(opencodeLimit("provider.budget-limit: paused", { resetAt: 5 }), { resetAt: null })
    assert.isUndefined(opencodeLimit("provider.go-access: denied", {}))
  })
})
