import { describe, expect, it } from "vitest"

import { cutOf } from "../src/chat/card.tsx"
import { fittingIn } from "../src/chat/markdown.tsx"
import { fitPills, type PillCache, type PillKeys, widthsFromCache } from "../src/chat/progress.tsx"
import { popoverRoom } from "../src/chat/waiting.tsx"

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

  it("shortens the pills from measured layout widths: to-do name, then agents, then messages, then tight", () => {
    const all = { agents: true, todo: true, messages: true }

    const measured = {
      agentsFull: 200,
      agentsShort: 56,
      todoBare: 86,
      messagesFull: 190,
      messagesShort: 64,
    }

    const gaps = 16

    expect(fitPills(all, { row: 0 })).toEqual({
      agentsShort: false,
      todoBare: false,
      messagesShort: false,
      tight: false,
    })

    expect(fitPills(all, { ...measured, row: 200 + 150 + 190 + gaps, todoPill: 150, todoName: 48 })).toEqual({
      agentsShort: false,
      todoBare: false,
      messagesShort: false,
      tight: false,
    })

    expect(fitPills(all, { ...measured, row: 200 + 95 + 190 + gaps, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: false,
      todoBare: true,
      messagesShort: false,
      tight: false,
    })

    expect(fitPills(all, { ...measured, row: 200 + 85 + 190 + gaps, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: false,
      tight: false,
    })
    expect(fitPills(all, { ...measured, row: 56 + 86 + 190 + gaps, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: false,
      tight: false,
    })

    expect(fitPills(all, { ...measured, row: 56 + 86 + 189 + gaps, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: true,
      tight: false,
    })
    expect(fitPills(all, { ...measured, row: 56 + 86 + 64 + gaps, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: true,
      tight: false,
    })

    expect(fitPills(all, { ...measured, row: 183, todoPill: 102, todoName: 0 })).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: true,
      tight: true,
    })

    expect(fitPills({ agents: true, todo: false, messages: true }, { ...measured, row: 250 + 8 })).toEqual({
      agentsShort: true,
      todoBare: false,
      messagesShort: false,
      tight: false,
    })
    expect(fitPills({ agents: true, todo: false, messages: true }, { ...measured, row: 200 + 8 })).toEqual({
      agentsShort: true,
      todoBare: false,
      messagesShort: true,
      tight: false,
    })
  })

  it("keeps unchanged pill widths when a waiting message arrives after the first layout", () => {
    const keysBefore: PillKeys = {
      agentsFull: "1|2 helpers · 1 working",
      agentsShort: "1|2",
      todoBare: "1|3 of 5",
      todoFlex: "350|1|2 helpers · 1 working|Read each change · 3 of 5|",
      messagesFull: "1|",
      messagesShort: "1|",
    }

    const cacheAfterFirstLayout: PillCache = {
      row: 350,
      agentsFull: { key: keysBefore.agentsFull, width: 190 },
      todoBare: { key: keysBefore.todoBare, width: 84 },
      todoPill: { key: keysBefore.todoFlex, width: 150 },
      todoName: { key: keysBefore.todoFlex, width: 48 },
    }

    expect(
      fitPills({ agents: true, todo: true, messages: false }, widthsFromCache(cacheAfterFirstLayout, keysBefore)),
    ).toEqual({
      agentsShort: false,
      todoBare: false,
      messagesShort: false,
      tight: false,
    })

    const keysAfterArrival: PillKeys = {
      ...keysBefore,
      todoFlex: "350|1|2 helpers · 1 working|Read each change · 3 of 5|1 message waiting",
      messagesFull: "1|1 message waiting",
      messagesShort: "1|1",
    }

    const cacheAfterArrival: PillCache = {
      ...cacheAfterFirstLayout,
      messagesFull: { key: keysAfterArrival.messagesFull, width: 175 },
    }

    const widthsAfterArrival = widthsFromCache(cacheAfterArrival, keysAfterArrival)

    expect(widthsAfterArrival.agentsFull).toBe(190)
    expect(widthsAfterArrival.todoBare).toBe(84)
    expect(widthsAfterArrival.messagesFull).toBe(175)
    expect(widthsAfterArrival.todoPill).toBeUndefined()
    expect(widthsAfterArrival.todoName).toBeUndefined()

    expect(fitPills({ agents: true, todo: true, messages: true }, widthsAfterArrival)).toEqual({
      agentsShort: true,
      todoBare: true,
      messagesShort: false,
      tight: false,
    })

    const scaledKeys: PillKeys = {
      agentsFull: "1.3|2 helpers · 1 working",
      agentsShort: "1.3|2",
      todoBare: "1.3|3 of 5",
      todoFlex: "350|1.3|2 helpers · 1 working|Read each change · 3 of 5|1 message waiting",
      messagesFull: "1.3|1 message waiting",
      messagesShort: "1.3|1",
    }

    expect(widthsFromCache(cacheAfterArrival, scaledKeys)).toEqual({
      row: 350,
      agentsFull: undefined,
      agentsShort: undefined,
      todoBare: undefined,
      todoPill: undefined,
      todoName: undefined,
      messagesFull: undefined,
      messagesShort: undefined,
    })
  })

  it("caps the waiting list height to the room between the header and the pill, leaving unmeasured heights open", () => {
    expect(popoverRoom({ page: undefined, top: 0, keyboard: 0, dock: undefined, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 0, top: 0, keyboard: 0, dock: 0, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 844, top: 98, keyboard: 0, dock: undefined, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 844, top: 98, keyboard: 0, dock: 150, pillY: 0 })).toBe(588)
    expect(popoverRoom({ page: 667, top: 90, keyboard: 280, dock: 150, pillY: 0 })).toBe(139)
    expect(popoverRoom({ page: 844, top: 98, keyboard: 310, dock: 180, pillY: 48 })).toBe(296)
    expect(popoverRoom({ page: 500, top: 100, keyboard: 200, dock: 150, pillY: 0 })).toBe(42)
    expect(popoverRoom({ page: 500, top: 100, keyboard: 320, dock: 150, pillY: 0 })).toBe(0)
  })
})
