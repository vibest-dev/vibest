import { assert, describe, it } from "@effect/vitest"
import { Text } from "@vibest/util/text"

describe("Text.cut", () => {
  it("never splits a surrogate pair: 498 ASCII characters then an emoji cut at 499", () => {
    const task = `${"a".repeat(498)}😀 and more`
    const shown = Text.cut(task, 499)

    assert.strictEqual(shown, "a".repeat(498))
    assert.isTrue(shown.isWellFormed())
    assert.strictEqual(Text.cut(task, 500), `${"a".repeat(498)}😀`)
    assert.strictEqual(Text.cut("short", 499), "short")
  })
})
