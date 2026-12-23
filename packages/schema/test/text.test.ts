import { assert, describe, it } from "@effect/vitest"

import { formatDelivery } from "../src/session.ts"
import { Text } from "../src/text.ts"

describe("Text.cut", () => {
  it("returns text within the limit whole and marks a cut", () => {
    assert.strictEqual(Text.cut("abc", 3), "abc")
    assert.strictEqual(Text.cut("abcdef", 4), "abc…")
    assert.strictEqual(Text.cut("abcdef", 4, " [cut]"), " [cut]")
  })

  it("never splits a surrogate pair or a grapheme cluster", () => {
    const family = "👨‍👩‍👧"
    const flagged = `ab${family}cd`

    for (let max = 1; max < flagged.length; max++) {
      const shown = Text.cut(flagged, max)
      const kept = shown.slice(0, -1)

      assert.isTrue(shown.endsWith("…"))
      assert.isTrue(flagged.startsWith(kept))
      assert.isTrue(kept.length <= 2 || kept === `ab${family}` || kept === `ab${family}c`)
    }

    assert.strictEqual(Text.cut("a😀b", 3), "a…")
  })

  it("marks a first line shown alone when more lines follow", () => {
    assert.strictEqual(Text.firstLine("one"), "one")
    assert.strictEqual(Text.firstLine("one \ntwo"), "one…")
  })

  it("shows the line of a place with one line before and after, and marks what it cut from them", () => {
    const text = "one\ntwo\nthree\nfour\nfive"

    assert.strictEqual(Text.around(text, text.indexOf("three"), 5, 100), "two\nthree\nfour")
    assert.strictEqual(Text.around(text, 0, 3, 100), "one\ntwo")
    assert.strictEqual(Text.around(text, text.indexOf("five"), 4, 100), "four\nfive")
    assert.strictEqual(Text.around(`${"x".repeat(50)}needle${"y".repeat(50)}`, 50, 6, 3), "…xxxneedleyyy…")
  })

  it("caps a list and counts what it left out", () => {
    assert.deepStrictEqual(Text.cap([1, 2, 3], 2), { shown: [1, 2], more: 1 })
    assert.deepStrictEqual(Text.cap([1], 2), { shown: [1], more: 0 })
  })

  it("a delivery preview marks a message with more lines and never splits a character", () => {
    const shown = formatDelivery([{ sender: { type: "user" }, text: `${"x".repeat(118)}😀 tail\nsecond` }])

    assert.strictEqual(shown, `Message from You\n${"x".repeat(118)}…`)
    assert.strictEqual(formatDelivery([{ sender: { type: "user" }, text: "hi\nthere" }]), "Message from You\nhi…")
  })
})
