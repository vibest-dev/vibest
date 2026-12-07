import { describe, expect, it } from "vitest"

import { composerTall } from "./composer.ts"

describe("composer", () => {
  it("is tall once the text has a second line or a line longer than fits beside the send button", () => {
    expect(composerTall("")).toBe(false)
    expect(composerTall("x".repeat(80))).toBe(false)
    expect(composerTall("x".repeat(81))).toBe(true)
    expect(composerTall("one\ntwo")).toBe(true)
  })
})
