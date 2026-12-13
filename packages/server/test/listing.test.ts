import { assert, describe, it } from "@effect/vitest"
import { nativeCursor } from "@vibest/core/machine/remote"
import { decodeCursor, encodeCursor, sessionTie } from "@vibest/schema/page"
import { afterAnchor, mergedPage } from "@vibest/server/listing"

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

  it("equal timestamps keep the displayed id, including the same bare id on mb and z", () => {
    const tied = mergedPage([row("ses_a", 5), row("mb/ses_a", 5), row("z/ses_a", 5)], [row("ses_a", 5)], 5)

    assert.deepStrictEqual(
      tied.data.map((r) => r.sessionId),
      ["mb/ses_a", "ses_a"],
    )
    assert.deepStrictEqual(tied.next, [5, "ses_a"])
    assert.deepStrictEqual(mergedPage([row("ses_a", 5), row("mb/ses_a", 5), row("z/ses_a", 5)], [], 1).next, [
      5,
      "mb/ses_a",
    ])
    assert.isUndefined(mergedPage([row("ses_a", 5), row("mb/ses_a", 5), row("z/ses_a", 5)], [], 5).next)
    assert.deepStrictEqual(
      afterAnchor([row("mb/ses_a", 5), row("ses_a", 5), row("z/ses_a", 5)], [5, "mb/ses_a"]).map((r) => r.sessionId),
      ["ses_a", "z/ses_a"],
    )
  })

  it("a machine bound excludes exactly the rows the displayed id already passed", () => {
    const machines = ["a", "mb", "ses", "z"]
    const bares = ["ses_a", "ses_b", "ses_m", "ses_z"]
    const keys = bares.flatMap((id) => ["", ...machines].map((machine) => (machine === "" ? id : `${machine}/${id}`)))

    for (const key of keys) {
      for (const machine of machines) {
        const bound = sessionTie(decodeCursor(nativeCursor(encodeCursor([5, key]), machine) ?? ""))

        assert.ok(bound)

        for (const bare of bares)
          assert.strictEqual(`${machine}/${bare}` > key, bare > bound[1], `${machine}/${bare} after ${key}`)
      }
    }
  })
})
