import { describe, expect, it } from "vitest"

import { escaped, markdownParts } from "./markdown-parts.ts"

const F = "```"

describe("markdown parts", () => {
  it("takes the top-level code blocks out of the text around them", () => {
    expect(markdownParts(["Run", "", F + "sh", "  a", "", "b", F, "then", "~~~", F, "~~~"].join("\n"))).toEqual([
      { source: "Run\n\n", code: null },
      { source: [F + "sh", "  a", "", "b", F].join("\n"), code: "  a\n\nb" },
      { source: "\nthen\n", code: null },
      { source: ["~~~", F, "~~~"].join("\n"), code: F },
    ])
  })

  it("closes a block only with a fence as long as the one that opened it", () => {
    const source = [F + "`", F, "x", F, F + "`"].join("\n")

    expect(markdownParts(source)).toEqual([{ source, code: [F, "x", F].join("\n") }])
  })

  it("does not close a block with a fence inside its code", () => {
    const source = [F, "    " + F, "    x", "    " + F, "> " + F, F].join("\n")

    expect(markdownParts(source)).toEqual([{ source, code: source.slice(4, -4) }])
  })

  it("keeps the blocks after a list apart from the block in it", () => {
    const parts = markdownParts(["- a", "  " + F, "  x", "  " + F, "", F, "y", F].join("\r\n"))

    expect(parts.map(({ code }) => code)).toEqual([null, "y"])
  })

  it.each([
    ["no block", "a `b` c"],
    ["a block in a list", ["1. a", "", "   " + F, "   x", "   " + F, "2. b"].join("\n")],
    ["a block that starts a list item", ["- " + F, "  x", "  " + F].join("\n")],
    ["a block in a quote", ["> " + F, "> x", "> " + F].join("\n")],
    ["an indented block closed at the margin", [" " + F, "x", F, "after"].join("\n")],
    ["a block that never closes", ["a", F, "x"].join("\n")],
    ["a block before one that never closes", [F, "x", F, "~~~", "y"].join("\n")],
    ["an empty block", [F, F].join("\n")],
    ["a link defined elsewhere", ["[a][1]", F, "x", F, "[1]: https://example.com"].join("\n")],
    ["code within a line", F + "x" + F],
  ])("leaves %s whole", (_, source) => {
    expect(markdownParts(source)).toEqual([{ source, code: null }])
  })

  it("draws plain text as it was written", () => {
    expect(escaped("Fix *_a_* in <b> #1\n- x")).toBe("Fix \\*\\_a\\_\\* in \\<b\\> \\#1\\\n\\- x")
    expect(escaped(" 1. C:\\a & 你好\n")).toBe("1\\. C\\:\\\\a \\& 你好")
  })
})
