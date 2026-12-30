import { describe, expect, it } from "vitest"

import type { Drawn } from "../src/surface.ts"
import { cutLeadingWords } from "../src/words.ts"

const md = (text: string, id = "t"): Drawn => ({ kind: "text", id, grow: false, caption: false, text })

describe("cutLeadingWords", () => {
  it("leaves short prose untouched and reports isCut = false", () => {
    const nodes = [md("Short note about the release.")]
    const result = cutLeadingWords(nodes, 480)

    expect(result.isCut).toBe(false)
    expect(result.kept).toEqual(nodes)
  })

  it("cuts prose longer than four wrapped lines on whole words", () => {
    const sentence = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")
    const result = cutLeadingWords([md(sentence)], 260)

    expect(result.isCut).toBe(true)
    expect(result.kept).toHaveLength(1)

    const text = result.kept[0]?.kind === "text" ? result.kept[0].text : ""

    expect(text.length).toBeGreaterThan(0)
    expect(text.length).toBeLessThan(sentence.length)
    expect(sentence.startsWith(text)).toBe(true)
  })

  it("cuts long unspaced Chinese prose after four lines without injecting spaces", () => {
    const prose = "这一段文字用来检查中文长问题在没有空格的情况下也会在第四行后被折叠并显示展开按钮。".repeat(6)
    const result = cutLeadingWords([md(prose)], 320)

    expect(result.isCut).toBe(true)
    expect(result.kept).toHaveLength(1)

    const text = result.kept[0]?.kind === "text" ? result.kept[0].text : ""

    expect(text.length).toBeGreaterThan(0)
    expect(text.length).toBeLessThan(prose.length)
    expect(prose.startsWith(text)).toBe(true)
  })

  it("drops a trailing heading or bold heading left dangling at the cut", () => {
    const body = [
      "Line one of the question.",
      "",
      "Line two.",
      "",
      "Line three.",
      "",
      "## Next heading",
      "",
      "Line five.",
    ]

    const result = cutLeadingWords([md(body.join("\n"))], 600)

    expect(result.isCut).toBe(true)

    const text = result.kept[0]?.kind === "text" ? result.kept[0].text : ""

    expect(text).not.toContain("Next heading")

    const boldBody = [
      "First line of the note.",
      "",
      "Second line of the note.",
      "",
      "**What changes**",
      "",
      "- One button.",
      "- Two buttons.",
    ]

    const boldResult = cutLeadingWords([md(boldBody.join("\n"))], 600)

    expect(boldResult.isCut).toBe(true)

    const boldText = boldResult.kept[0]?.kind === "text" ? boldResult.kept[0].text : ""

    expect(boldText).not.toContain("What changes")
  })
})
