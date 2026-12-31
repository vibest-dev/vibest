import { describe, expect, it } from "vitest"

import { cutOf } from "../src/chat/card.tsx"
import { fittingIn } from "../src/chat/markdown.tsx"
import { fitPills } from "../src/chat/progress.tsx"

describe("what has to fit on a small phone", () => {
  it("gives a table's narrow columns their width and shares the rest", () => {
    expect(fittingIn(320, [116, 72, 360])).toEqual([116, 72, 124])
    expect(fittingIn(320, [100, 72, 90])).toEqual([100, 72, 90])
  })

  it("cuts a card between two answers, never through one", () => {
    expect(cutOf([140, 218, 296], 320)).toBe(320)
    expect(cutOf([140, 218, 296], 290)).toBe(222)
    expect(cutOf([296, 140, 218], 290)).toBe(222)
    expect(cutOf([], 300)).toBe(300)
    expect(cutOf([140, 218], 100)).toBe(100)
  })

  it("shortens the pills over the field in order: to-do name, then agents, then messages", () => {
    const agents = { full: 200, short: 56 }
    const todo = { full: 220, minName: 110, bare: 86 }
    const messages = { full: 190, short: 64 }
    const gaps = 16

    expect(fitPills(200 + 220 + 190 + gaps, agents, todo, messages)).toEqual({
      agentsShort: false,
      todo: "full",
      messagesShort: false,
    })
    expect(fitPills(200 + 150 + 190 + gaps, agents, todo, messages)).toEqual({
      agentsShort: false,
      todo: "cut",
      messagesShort: false,
    })
    expect(fitPills(200 + 95 + 190 + gaps, agents, todo, messages)).toEqual({
      agentsShort: false,
      todo: "bare",
      messagesShort: false,
    })
    expect(fitPills(200 + 85 + 190 + gaps, agents, todo, messages)).toEqual({
      agentsShort: true,
      todo: "bare",
      messagesShort: false,
    })
    expect(fitPills(56 + 86 + 190 + gaps, agents, todo, messages)).toEqual({
      agentsShort: true,
      todo: "bare",
      messagesShort: false,
    })
    expect(fitPills(56 + 86 + 189 + gaps, agents, todo, messages)).toEqual({
      agentsShort: true,
      todo: "bare",
      messagesShort: true,
    })

    expect(fitPills(200 + 120 + 8, agents, todo, null)).toEqual({
      agentsShort: false,
      todo: "cut",
      messagesShort: false,
    })
    expect(fitPills(250 + 8, agents, null, messages)).toEqual({
      agentsShort: true,
      todo: "bare",
      messagesShort: false,
    })
    expect(fitPills(200 + 8, agents, null, messages)).toEqual({
      agentsShort: true,
      todo: "bare",
      messagesShort: true,
    })
    expect(fitPills(100, null, null, messages)).toEqual({
      agentsShort: false,
      todo: "bare",
      messagesShort: true,
    })
  })
})
