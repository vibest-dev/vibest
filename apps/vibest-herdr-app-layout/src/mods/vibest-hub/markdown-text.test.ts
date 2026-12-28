import { describe, expect, it } from "vitest"

import { codeBlocks, plainSource, writtenSource } from "./markdown-text.ts"

const F = "```"
const lines = (...all: string[]): string => all.join("\n")

describe("code blocks", () => {
  it("takes the code of each top-level block, without its fences", () => {
    const text = lines("Run", "", F + "sh", "  a", "", "b", F, "then", "~~~", F, "~~~")

    expect(codeBlocks(text)).toEqual(["  a\n\nb", F])
    expect(codeBlocks(text.replaceAll("\n", "\r\n"))).toEqual(["  a\n\nb", F])
  })

  it("does not end a block at a fence inside its code", () => {
    const code = lines("    " + F, "    x", "    " + F, "> " + F)

    expect(codeBlocks(lines(F, code, F))).toEqual([code])
    expect(codeBlocks(lines(F + "`", F, "x", F, F + "`"))).toEqual([lines(F, "x", F)])
  })

  it("skips a block in a list and takes the one after it", () => {
    expect(codeBlocks(lines("- a", "  " + F, "  x", "  " + F, "", F, "y", F))).toEqual(["y"])
  })

  it.each([
    ["no block", "a `b` c"],
    ["a block in a quote", lines("> " + F, "> x", "> " + F)],
    ["a block that never closes", lines("a", F, "x")],
    ["an empty block", lines(F, F)],
    ["code within a line", F + "x" + F],
  ])("finds none in %s", (_, text) => {
    expect(codeBlocks(text)).toEqual([])
  })
})

describe("words a person wrote", () => {
  it("keeps the spaces and blank lines of a draft without a code block", () => {
    const source = writtenSource("\nserver:\r\n  port:  1 \n\n\t- *x*\n")

    expect(source).toBe("server\\:\\\n&#32;&#32;port\\:  1&#32;\\\n\\\n&#9;\\- \\*x\\*")
    expect(codeBlocks(source)).toEqual([])
  })

  it("shows fences and references as they were typed", () => {
    expect(writtenSource(F + "\n&#32;")).toBe("\\`\\`\\`\\\n\\&\\#32\\;")
  })
})

describe("plain text", () => {
  it("escapes what Markdown would read as markup", () => {
    expect(plainSource("Fix *_a_* in <b> #1 \n- x\n")).toBe("Fix \\*\\_a\\_\\* in \\<b\\> \\#1\\\n\\- x")
    expect(plainSource(" 1. C:\\a & 你好 ")).toBe("1\\. C\\:\\\\a \\& 你好")
  })

  it("leaves one line with two spaces after a full stop as text", () => {
    expect(plainSource(" Done.  Go on? ")).toBe("Done\\.  Go on\\?")
  })

  it("puts text whose spaces Markdown would fold in a code block", () => {
    const text = "Use this config?\nserver:\n  port: 8080"

    expect(codeBlocks(plainSource(text))).toEqual([text])
    expect(codeBlocks(plainSource("a  b\nc"))).toEqual(["a  b\nc"])
    expect(codeBlocks(plainSource("a\nb  c"))).toEqual(["a\nb  c"])
    expect(codeBlocks(plainSource("a\tb"))).toEqual(["a\tb"])
    expect(codeBlocks(plainSource("  a:\n    b"))).toEqual(["  a:\n    b"])
    expect(codeBlocks(plainSource("\ta\n" + F))).toEqual(["\ta\n" + F])
  })
})
