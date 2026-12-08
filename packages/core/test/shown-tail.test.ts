import { assert, describe, it } from "@effect/vitest"
import { shownTail } from "@vibest/core/runtime/registry"

describe("shownTail", () => {
  it("keeps the last 10 lines, each cut to 200 characters, 2000 in all", () => {
    const screen = Array.from({ length: 40 }, (_, i) => `line${i}`.padEnd(65_536, "x")).join("\n")
    const shown = shownTail(screen)
    const lines = shown.split("\n")
    assert.strictEqual(lines[0]!.slice(0, 6), "line30")
    assert.notInclude(shown, "line29")
    assert.deepStrictEqual(
      lines.slice(0, 9).map((line) => line.length),
      Array.from({ length: 9 }, () => 200),
    )
    assert.strictEqual(shown.length, 2000)
  })

  it("a short screen is shown whole, and a caller may ask for fewer lines", () => {
    assert.strictEqual(shownTail("a\nb\nc"), "a\nb\nc")
    assert.strictEqual(shownTail("a\nb\nc", 2), "b\nc")
  })
})
