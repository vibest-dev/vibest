import { beforeEach, describe, expect, it } from "vitest"

import { EdgeTiming, type PointerStep } from "./edge-timing.ts"

const END = 260
const INSIDE = 120
const OUTSIDE = 500

describe("the hidden sidebar at the edge of the window", () => {
  let now: number
  let timers: { readonly at: number; readonly run: () => void }[]
  let moves: boolean[]
  let edge: EdgeTiming

  const look = (x: number, held = false, step: PointerStep = "move"): void => {
    edge.point(x, step)
    edge.look({ end: END, held })
  }

  const wait = (ms: number): void => {
    now += ms
    const due = timers.filter((timer) => timer.at <= now)

    timers = timers.filter((timer) => timer.at > now)
    due.forEach((timer) => timer.run())
  }

  const comeOut = (): void => {
    look(1)
    wait(150)
  }

  beforeEach(() => {
    now = 0
    timers = []
    moves = []
    edge = new EdgeTiming(
      (ms, run) => void timers.push({ at: now + ms, run }),
      (open) => moves.push(open),
    )
  })

  it("comes out once the pointer has rested at the edge for 150 ms", () => {
    look(3)
    wait(100)
    look(2)
    wait(49)
    expect(moves).toEqual([])

    wait(1)
    expect(moves).toEqual([true])
  })

  it("stays hidden when the pointer only touches the edge", () => {
    look(3)
    wait(149)
    look(4)
    wait(1000)

    expect(moves).toEqual([])
  })

  it("goes 300 ms after the pointer has left it, and stays when the pointer comes back before", () => {
    comeOut()
    look(INSIDE)
    look(OUTSIDE)
    wait(299)
    look(INSIDE)
    wait(1000)
    expect(moves).toEqual([true])

    look(OUTSIDE)
    wait(300)
    expect(moves).toEqual([true, false])
  })

  it("stays while a menu or a card holds it and goes after it", () => {
    comeOut()
    look(INSIDE, true)
    look(OUTSIDE, true)
    wait(5000)
    expect(moves).toEqual([true])

    look(OUTSIDE, false)
    wait(300)
    expect(moves).toEqual([true, false])
  })

  it("goes 300 ms after a drag out of it was let go, and not during the drag", () => {
    comeOut()
    look(INSIDE)
    look(OUTSIDE, false, "drag")
    wait(1000)
    expect(moves).toEqual([true])

    look(OUTSIDE, false, "release")
    wait(299)
    expect(moves).toEqual([true])

    wait(1)
    expect(moves).toEqual([true, false])
  })

  it("stays hidden when a drag ends at the edge", () => {
    look(OUTSIDE)
    look(1, false, "drag")
    wait(1000)
    look(1, false, "release")
    wait(1000)

    expect(moves).toEqual([])
  })

  it("goes at once when the sidebar is put back, and does not come out from an old rest at the edge", () => {
    comeOut()
    edge.shut()
    expect(moves).toEqual([true, false])

    look(1)
    edge.shut()
    wait(1000)
    expect(moves).toEqual([true, false])
  })
})
