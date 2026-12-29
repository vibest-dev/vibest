import { describe, expect, it } from "vitest"

import { DEFAULT_QUESTION_WEIGHT, maxQuestionHeight, nextQuestionWeight, shouldScrollAll } from "./question-sizing.ts"

describe("question sizing", () => {
  it("caps collapsed pane at half height and expanded pane with controls at two thirds", () => {
    expect(maxQuestionHeight(800, false, true)).toBe(400)
    expect(maxQuestionHeight(800, true, false)).toBe(400)
    expect(maxQuestionHeight(800, true, true)).toBe(533)
  })

  it("shrinks weight to fit a short question and stops within tolerance", () => {
    const initialPaneH = Math.round(800 * (DEFAULT_QUESTION_WEIGHT / (1 + DEFAULT_QUESTION_WEIGHT)))
    const smaller = nextQuestionWeight(initialPaneH, 200, DEFAULT_QUESTION_WEIGHT, false, false)

    expect(smaller).not.toBeNull()
    expect(smaller!).toBeLessThan(DEFAULT_QUESTION_WEIGHT)

    const settledPaneH = Math.round(800 * (smaller! / (1 + smaller!)))

    expect(nextQuestionWeight(settledPaneH, 200, smaller!, false, false)).toBeNull()
  })

  it("grows up to 2/3 when expanded with controls and switches to scrollAll on low windows", () => {
    const expandedW = nextQuestionWeight(400, 620, 1.0, true, true)

    expect(expandedW).not.toBeNull()
    expect(expandedW!).toBeCloseTo(2.0, 1)

    expect(shouldScrollAll(220, 180, 0, true)).toBe(true)
    expect(shouldScrollAll(420, 150, 0, true)).toBe(false)
    expect(shouldScrollAll(260, 150, 96, true)).toBe(true)
  })
})
