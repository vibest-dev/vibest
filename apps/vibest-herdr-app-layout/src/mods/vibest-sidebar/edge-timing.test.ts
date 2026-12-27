import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EdgeTiming } from "./edge-timing.ts"

const END = 260
const INSIDE = 120
const OUTSIDE = 500

describe("the hidden sidebar at the edge of the window", () => {
  let moves: boolean[]
  let edge: EdgeTiming

  const look = (x: number | null, menuOpen = false): void => edge.look({ x, end: END, menuOpen })

  const comeOut = (): void => {
    look(1)
    vi.advanceTimersByTime(150)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    moves = []
    edge = new EdgeTiming(
      (ms, run) => void setTimeout(run, ms),
      (open) => moves.push(open),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("comes out once the pointer has rested at the edge for 150 ms", () => {
    look(3)
    vi.advanceTimersByTime(100)
    look(2)
    vi.advanceTimersByTime(49)
    expect(moves).toEqual([])

    vi.advanceTimersByTime(1)
    expect(moves).toEqual([true])
  })

  it("stays hidden when the pointer only touches the edge", () => {
    look(3)
    vi.advanceTimersByTime(149)
    look(4)
    vi.advanceTimersByTime(1000)

    expect(moves).toEqual([])
  })

  it("goes 300 ms after the pointer has left it, and stays when the pointer comes back before", () => {
    comeOut()
    look(INSIDE)
    look(OUTSIDE)
    vi.advanceTimersByTime(299)
    look(INSIDE)
    vi.advanceTimersByTime(1000)
    expect(moves).toEqual([true])

    look(OUTSIDE)
    vi.advanceTimersByTime(300)
    expect(moves).toEqual([true, false])
  })

  it("stays while a menu is open and goes after it", () => {
    comeOut()
    look(INSIDE, true)
    look(OUTSIDE, true)
    vi.advanceTimersByTime(5000)
    expect(moves).toEqual([true])

    look(OUTSIDE, false)
    vi.advanceTimersByTime(300)
    expect(moves).toEqual([true, false])
  })

  it("goes at once when the sidebar is put back, and does not come out from an old rest at the edge", () => {
    comeOut()
    edge.shut()
    expect(moves).toEqual([true, false])

    look(1)
    edge.shut()
    vi.advanceTimersByTime(1000)
    expect(moves).toEqual([true, false])
  })
})
