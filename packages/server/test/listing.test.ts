import { assert, describe, it } from "@effect/vitest"
import { decodeCursor, encodeCursor, sessionTie } from "@vibest/schema/page"
import { afterAnchor, mergedPage } from "@vibest/server/listing"

describe("List", () => {
  const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
  const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
  const row = (sessionId: string, createdAt: number, environmentId = a) => ({ sessionId, createdAt, environmentId })

  it("a merged page stops at the last row of a machine that has more and continues after it", () => {
    const away = [row("b1", 1), row("b2", 2), row("b3", 3)]
    const page = mergedPage([row("a1", 100), ...away], [away[2]!], 5)

    assert.deepStrictEqual(
      page.data.map((r) => r.sessionId),
      ["b1", "b2", "b3"],
    )
    assert.deepStrictEqual(page.next, [3, "b3", a])

    const whole = mergedPage([row("a1", 100), ...away], [], 5)
    assert.deepStrictEqual(
      whole.data.map((r) => r.sessionId),
      ["b1", "b2", "b3", "a1"],
    )
    assert.isUndefined(whole.next)
  })

  it("equal timestamps and identical session IDs still advance by owner", () => {
    const id = "ses_aaaaaaaaaaaa0000000000000A"
    const rows = [row(id, 5, c), row(id, 5, a), row(id, 5, b)]
    const tied = mergedPage(rows, [row(id, 5, b)], 5)
    assert.deepStrictEqual(tied.data, [row(id, 5, a), row(id, 5, b)])
    assert.deepStrictEqual(tied.next, [5, id, b])
    assert.deepStrictEqual(mergedPage(rows, [], 1).next, [5, id, a])
    assert.isUndefined(mergedPage(rows, [], 5).next)
    assert.deepStrictEqual(afterAnchor(rows, tied.next), [row(id, 5, c)])
  })
  it("the cursor round trips exactly those triples and rejects bare and malformed owners", () => {
    const key = [5, "ses_aaaaaaaaaaaa0000000000000A", b]
    assert.deepStrictEqual([...(sessionTie(decodeCursor(encodeCursor(key))) ?? [])], key)

    for (const invalid of [key.slice(0, 2), [5, key[1]!, "same"], [5, "ses_a", a], [...key, 1]])
      assert.isUndefined(sessionTie(decodeCursor(encodeCursor(invalid))))
  })
})
