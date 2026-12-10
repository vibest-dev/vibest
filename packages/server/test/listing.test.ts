import { assert, describe, it } from "@effect/vitest"
import { mergedPage } from "@vibest/server/listing"

describe("List", () => {
  it("a merged page stops at the last row of a machine that has more and continues after it", () => {
    const row = (sessionId: string, createdAt: number) => ({ sessionId, createdAt })
    const away = [row("b1", 1), row("b2", 2), row("b3", 3)]
    const page = mergedPage([row("a1", 100), ...away], [away[2]!], 5)

    assert.deepStrictEqual(
      page.data.map((r) => r.sessionId),
      ["b1", "b2", "b3"],
    )
    assert.deepStrictEqual(page.next, [3, "b3"])

    const whole = mergedPage([row("a1", 100), ...away], [], 5)
    assert.deepStrictEqual(
      whole.data.map((r) => r.sessionId),
      ["b1", "b2", "b3", "a1"],
    )
    assert.isUndefined(whole.next)
  })
})
