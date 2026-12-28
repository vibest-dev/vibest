import { assert, describe, it } from "@effect/vitest"
import { resetTimeIn } from "@vibest/core/harness/reset-time"
import { DateTime } from "effect"

const NOW = Date.parse("2026-12-28T14:00:00Z")
const NEW_YORK = DateTime.zoneMakeNamedUnsafe("America/New_York")

const read = (text: string) => {
  const at = resetTimeIn(text, NOW, NEW_YORK)

  return at === undefined ? undefined : new Date(at).toISOString()
}

describe("the reset time in an error", () => {
  it("reads a span", () => {
    assert.strictEqual(
      read("You have hit your ChatGPT usage limit (plus plan). Try again in ~42 min."),
      "2026-12-28T14:42:00.000Z",
    )
    assert.strictEqual(read("429 Monthly allowance reached (resets in 5h 18m)."), "2026-12-28T19:18:00.000Z")
    assert.strictEqual(read("429 quota. Resets in 12d 4h. Learn more"), "2027-01-09T18:00:00.000Z")
    assert.strictEqual(read("Individual quota reached. Resets in 4m42s."), "2026-12-28T14:04:42.000Z")
    assert.strictEqual(read("Server requested 344s retry delay (max: 60s). 429"), "2026-12-28T14:05:44.000Z")
    assert.strictEqual(read("Hugging Face rate limit reached; retry in 30s"), "2026-12-28T14:00:30.000Z")
  })

  it("reads a clock time, in its zone or else the machine's", () => {
    assert.strictEqual(read("You’ve hit your usage limit. Try again at 3:06 PM."), "2026-12-28T20:06:00.000Z")
    assert.strictEqual(read("usage limit. Try again at 8:00 AM."), "2026-12-29T13:00:00.000Z")
    assert.strictEqual(read("usage limit. Try again at Jan 2nd, 2027 3:06 PM."), "2027-01-02T20:06:00.000Z")
    assert.strictEqual(
      read("You've hit your weekly limit · resets Dec 30 at 3pm (America/Los_Angeles)"),
      "2026-12-30T23:00:00.000Z",
    )
    assert.strictEqual(read("You've hit your limit · resets 5am (Asia/Shanghai)"), "2026-12-28T21:00:00.000Z")
  })

  it("guesses nothing", () => {
    assert.isUndefined(read("You’ve hit the rate limit for your plan. Upgrade your account or try again later."))
    assert.isUndefined(read("rate_limit: 429 Too Many Requests"))
    assert.isUndefined(read("usage limit, resets 5am (Mars/Olympus)"))
  })
})
