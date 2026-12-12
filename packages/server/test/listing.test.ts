import { assert, describe, it } from "@effect/vitest"
import { afterAnchor, mergedPage, sourcePage } from "@vibest/server/listing"

describe("List", () => {
  const row = (sessionId: string, createdAt: number) => ({ sessionId, createdAt })

  it("a merged page stops at the last row of a machine that has more and continues after it", () => {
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

  it("ties on creation time follow the bare id, and a qualified anchor does not readmit its own row", () => {
    const tied = mergedPage([row("ses_a", 5), row("mb/ses_b", 5), row("ses_c", 5)], [row("mb/ses_b", 5)], 5)

    assert.deepStrictEqual(
      tied.data.map((r) => r.sessionId),
      ["ses_a", "mb/ses_b"],
    )
    assert.deepStrictEqual(tied.next, [5, "mb/ses_b"])
    assert.deepStrictEqual(
      afterAnchor([row("mb/ses_b", 5), row("ses_a", 5), row("ses_c", 5)], [5, "mb/ses_b"]).map((r) => r.sessionId),
      ["ses_c"],
    )
    assert.deepStrictEqual(sourcePage({ limit: 1, after: [5, "mb/ses_b"] }), { limit: 1, after: [5, "ses_b"] })
    assert.deepStrictEqual(sourcePage({ limit: 1 }), { limit: 1 })
  })
})
