import { CONTENT_LIMIT, contentMatches, hitRange, lineRange } from "@vibest/state/content-search"
import { describe, expect, test } from "vitest"

const parts = (output: string, query: string) =>
  contentMatches(output, query).hits.map(({ before, match, after }) => [before, match, after])

describe("contentMatches", () => {
  test("file names and lines can contain colons", () => {
    const found = contentMatches("a:b\x002\x00  Card: red\na:b\x005\x00card\n./b\x007:use cards::Deck;\n", "card")

    expect(found.hits.map((hit) => [hit.path, hit.line, hit.before + hit.match + hit.after])).toEqual([
      ["a:b", 2, "Card: red"],
      ["a:b", 5, "card"],
      ["b", 7, "use cards::Deck;"],
    ])
    expect(found.more).toBe(false)
  })

  test("a line keeps its start and its match, in either case", () => {
    expect(parts("sign\x001\x00  Pickup after 18:00\nsign\x002\x00取货时间到 18:00 为止\n", "18:00")).toEqual([
      ["Pickup after ", "18:00", ""],
      ["取货时间到 ", "18:00", " 为止"],
    ])
    expect(parts("sign\x001\x00Pickup", "pickUP")).toEqual([["", "Pickup", ""]])
  })

  test("only an extra line means there is more, and a long line keeps what is near the match", () => {
    const row = `file\x001\x00${"字".repeat(200)}needle\n`
    const full = contentMatches(row.repeat(CONTENT_LIMIT), "needle")

    expect(full.hits[0]!.before).toBe("字".repeat(120))
    expect(full.more).toBe(false)

    const longer = contentMatches(row.repeat(CONTENT_LIMIT + 1), "needle")

    expect(longer.hits).toHaveLength(CONTENT_LIMIT)
    expect(longer.more).toBe(true)
  })
})

test("lineRange is where the line stands in the text", () => {
  expect(lineRange("one\n取货\nthree", 2)).toEqual({ start: 4, end: 6 })
  expect(lineRange("one", 9)).toEqual({ start: 3, end: 3 })
})

test("hitRange is where the found words stand in the text", () => {
  const [hit] = contentMatches("sign\x002\x00  Pickup after 18:00\n", "18:00").hits

  expect(hitRange("one\n  Pickup after 18:00\n", hit!)).toEqual({ start: 19, end: 24 })
  expect(hitRange("one\nchanged since", hit!)).toEqual({ start: 4, end: 17 })

  const [spaced] = contentMatches("sign\x001\x00  if (ready) {\n", "  if").hits

  expect(hitRange("  if (ready) {", spaced!)).toEqual({ start: 0, end: 4 })
})
