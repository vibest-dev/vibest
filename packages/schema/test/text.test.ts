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

  it("caps a list and counts what it left out", () => {
    assert.deepStrictEqual(Text.cap([1, 2, 3], 2), { shown: [1, 2], more: 1 })
    assert.deepStrictEqual(Text.cap([1], 2), { shown: [1], more: 0 })
  })

  it("a delivery preview marks a message with more lines and never splits a character", () => {
    const shown = formatDelivery([{ sender: { type: "user" }, text: `${"x".repeat(118)}😀 tail\nsecond` }])

    assert.strictEqual(shown, `Message from User\n${"x".repeat(118)}…`)
    assert.strictEqual(formatDelivery([{ sender: { type: "user" }, text: "hi\nthere" }]), "Message from User\nhi…")
  })

  it("a notice from vibest shows its whole first line, so what it tells the reader to run is never cut", () => {
    const notice =
      "ses_d579ddc9affeRj8AIT0t2qmFVd (Find build and test steps) failed to start pi: pi 0.84.2 is too old (requires >= 0.84.3). Update Node.js first if it is older than 22.19. Run vibest harness upgrade pi"

    assert.strictEqual(formatDelivery([{ sender: { type: "vibest" }, text: notice }]), `Message from Vibest\n${notice}`)
    assert.strictEqual(
      formatDelivery([{ sender: { type: "vibest" }, text: `${notice}\nmore` }]),
      `Message from Vibest\n${notice}…`,
    )
  })
})
