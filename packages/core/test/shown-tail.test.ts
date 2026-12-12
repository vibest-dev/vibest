import { assert, describe, it } from "@effect/vitest"
import { shownTail } from "@vibest/core/session/screen"

describe("shownTail", () => {
  it("keeps the last 10 lines, each cut to 200 characters with a mark", () => {
    const screen = Array.from({ length: 40 }, (_, i) => `line${i}`.padEnd(65_536, "x")).join("\n")
    const shown = shownTail(screen)
    const lines = shown.split("\n")
    assert.strictEqual(lines.length, 10)
    assert.strictEqual(lines[0]!.slice(0, 6), "line30")
    assert.notInclude(shown, "line29")
    assert.isTrue(lines.every((line) => line.length === 200 && line.endsWith("…")))
  })

  it("a short screen is shown whole, and a caller may ask for fewer lines", () => {
    assert.strictEqual(shownTail("a\nb\nc"), "a\nb\nc")
    assert.strictEqual(shownTail("a\nb\nc", 2), "b\nc")
  })
})
