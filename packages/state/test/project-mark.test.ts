import { describe, expect, it } from "vitest"

import { chosenMark, chosenText, projectMark } from "../src/project-mark.ts"

describe("projectMark", () => {
  it("takes two letters from the name: first and last of one word, or the initials of the first and last word", () => {
    expect(projectMark("abaopro").text).toBe("AO")
    expect(projectMark("vibest-remote-test").text).toBe("VT")
    expect(projectMark("acme/vibest").text).toBe("AV")
    expect(projectMark("x").text).toBe("XX")
  })

  it("keeps one ideograph alone and falls back when the name has no letters", () => {
    expect(projectMark("阿宝").text).toBe("阿")
    expect(projectMark("--").text).toBe("PR")
  })

  it("gives the same name the same colour, whatever its case", () => {
    expect(projectMark("Vibest").color).toBe(projectMark("vibest").color)
  })

  it("lets a chosen text or colour replace the made one, and keeps at most two glyphs of what was typed", () => {
    expect(chosenMark("abaopro", { text: "🐯" }).text).toBe("🐯")
    expect(chosenMark("abaopro", { color: "#d9649a" })).toEqual({ text: "AO", color: "#d9649a", fill: "#d9649a24" })
    expect(chosenMark("abaopro", { text: "" }).text).toBe("AO")
    expect(chosenText("  abc ")).toBe("ab")
  })
})
