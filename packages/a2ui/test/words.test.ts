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

  it("keeps the first block whole even when longer than four lines and never cuts inside a link or path", () => {
    const longLink =
      "Review [the full carrier shipping guide](https://example.com/very/long/path/to/carrier-shipping-guide.md) " +
      "and compare `artifacts/delivery/very-long-carrier-rate-table-2026.md` before choosing a branch. " +
      Array.from({ length: 25 }, (_, i) => `word${i}`).join(" ")

    const single = cutLeadingWords([md(longLink)], 260)

    expect(single.isCut).toBe(false)
    expect(single.kept).toEqual([md(longLink)])

    const withSecond = cutLeadingWords([md(`${longLink}\n\nSecond paragraph after the link.`)], 260)

    expect(withSecond.isCut).toBe(true)
    expect(withSecond.kept[0]?.kind === "text" ? withSecond.kept[0].text : "").toBe(longLink)
  })

  it("folds only between whole blocks around four lines and never cuts a code block", () => {
    const code = "```ts\nconst a = 1\nconst b = 2\nconst c = 3\nconst d = 4\nconst e = 5\nconst f = 6\n```"

    const codeFirst = cutLeadingWords([md(`${code}\n\nNotes after the code.`)], 480)

    expect(codeFirst.isCut).toBe(true)
    expect(codeFirst.kept[0]?.kind === "text" ? codeFirst.kept[0].text : "").toBe(code)

    const codeSecond = cutLeadingWords([md(`Intro paragraph.\n\n${code}`)], 480)

    expect(codeSecond.isCut).toBe(true)
    expect(codeSecond.kept[0]?.kind === "text" ? codeSecond.kept[0].text : "").toBe("Intro paragraph.")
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

    expect(text).toBe(["Line one of the question.", "Line two.", "Line three."].join("\n\n"))

    const boldBody = [
      "First line of the note.",
      "",
      "Second line of the note.",
      "",
      "Third line of the note.",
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
