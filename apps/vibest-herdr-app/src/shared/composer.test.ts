import { describe, expect, it } from "vitest"

import {
  addQuote,
  composerEmpty,
  composerTall,
  inlineQuote,
  messageWithQuotes,
  sentText,
  shownText,
  tokenSpacing,
} from "./composer.ts"

describe("composer", () => {
  it("is tall once the text has a second line or a line longer than fits beside the send button", () => {
    expect(composerTall("")).toBe(false)
    expect(composerTall("x".repeat(80))).toBe(false)
    expect(composerTall("x".repeat(81))).toBe(true)
    expect(composerTall("one\ntwo")).toBe(true)
  })

  it("measures what the input shows: a token counts as its label, not the text it carries", () => {
    const text = `see ${'"a long quoted passage"'} and ${'"another"'} here`

    const shown = shownText({
      text,
      tokens: [
        { range: { start: 4, end: 27 }, token: { id: "q1", text: '"a long quoted passage"', label: "a long…" } },
        { range: { start: 32, end: 41 }, token: { id: "q2", text: '"another"' } },
      ],
    })

    expect(shown).toBe('see a long… and "another" here')
  })

  it("sends each token as the passage it stands for, wherever it sits in the text", () => {
    const content = {
      text: "see a long… and more… here",
      tokens: [
        { range: { start: 4, end: 11 }, token: { id: "q1", text: "a long…", label: "a long…" } },
        { range: { start: 16, end: 21 }, token: { id: "q2", text: "more…", label: "more…" } },
      ],
    }

    expect(sentText(content, { q1: '"a long quoted passage"', q2: '"more of it"' })).toBe(
      'see "a long quoted passage" and "more of it" here',
    )
    expect(sentText({ text: "plain", tokens: [] }, {})).toBe("plain")
  })

  it("keeps each quoted passage once, and sends them as quote blocks above the typed text", () => {
    const quotes = addQuote(addQuote(addQuote([], " Both helpers are done. "), "one\n\ntwo"), "one\n\ntwo")

    expect(quotes).toEqual(["Both helpers are done.", "one\n\ntwo"])
    expect(addQuote(quotes, "  ")).toEqual(quotes)
    expect(messageWithQuotes(quotes, " Merge both. ")).toBe(
      "> Both helpers are done.\n\n> one\n>\n> two\n\nMerge both.",
    )
    expect(messageWithQuotes([], "Merge both.")).toBe("Merge both.")
    expect(messageWithQuotes(["only a quote"], "")).toBe("> only a quote")
  })

  it("turns a selected passage into one line the input accepts as a token, and a short label to show for it", () => {
    expect(inlineQuote(" both branches are ready ")).toEqual({
      text: '"both branches are ready"',
      label: "both branches are ready",
    })

    expect(inlineQuote("one\n\ttwo\u0007 three")).toEqual({ text: '"one two three"', label: "one two three" })
    expect(inlineQuote("x".repeat(50)).label).toBe(`${"x".repeat(40)}…`)
  })

  it("puts a space on each side of a token unless one is already there, and none before it at the start", () => {
    expect(tokenSpacing("", 0, 0)).toEqual({ before: "", after: " " })
    expect(tokenSpacing("see this", 3, 3)).toEqual({ before: " ", after: "" })
    expect(tokenSpacing("seethis", 3, 3)).toEqual({ before: " ", after: " " })
    expect(tokenSpacing("see ", 4, 4)).toEqual({ before: "", after: " " })
  })

  it("is empty, so a draft that failed to send may come back, only with no text and no quote in it", () => {
    expect(composerEmpty("", [])).toBe(true)
    expect(composerEmpty(" \n", [])).toBe(true)
  })

  it("is not empty once the person typed or quoted something while the message was being sent", () => {
    expect(composerEmpty("next", [])).toBe(false)
    expect(composerEmpty("", ["quoted"])).toBe(false)
  })
})
