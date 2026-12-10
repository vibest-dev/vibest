import { assert, describe, it } from "@effect/vitest"
import { mergedPage, taskForLs } from "@vibest/server/listing"

describe("List", () => {
  it("cuts a task past 500 characters to 499 and an ellipsis, and keeps a shorter one whole", () => {
    assert.strictEqual(taskForLs("e".repeat(500)), "e".repeat(500))
    assert.strictEqual(taskForLs("p".repeat(501)), `${"p".repeat(499)}…`)
    assert.isNull(taskForLs(null))
  })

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
