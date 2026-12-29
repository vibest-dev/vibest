import { describe, expect, it } from "vitest"

import { chosenMark, chosenText, COLORS, PROJECT_COLORS, projectMark, withProjectColor } from "../src/project-mark.ts"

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

  it("exposes named project colors and updates or clears a project's chosen color", () => {
    expect(PROJECT_COLORS.map((entry) => entry.name)).toEqual(["Teal", "Orange", "Blue", "Violet", "Green", "Pink"])
    expect(PROJECT_COLORS.map((entry) => entry.color)).toEqual(COLORS)

    const initial = { other: { text: "AB" } }
    const colored = withProjectColor(initial, "proj", "#22a99a")

    expect(colored).toEqual({ other: { text: "AB" }, proj: { color: "#22a99a" } })
    expect(withProjectColor(colored, "proj", "#22a99a")).toBe(colored)
    expect(withProjectColor(colored, "proj", null)).toEqual(initial)

    const withBoth = withProjectColor(initial, "other", "#5b8def")

    expect(withBoth).toEqual({ other: { text: "AB", color: "#5b8def" } })
    expect(withProjectColor(withBoth, "other", null)).toEqual({ other: { text: "AB" } })
    expect(withProjectColor(initial, "proj", null)).toBe(initial)
  })
})
