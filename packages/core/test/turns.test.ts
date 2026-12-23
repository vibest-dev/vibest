import { assert, describe, it } from "@effect/vitest"
import { goalOf, outsideTurns, savedOf } from "@vibest/core/session/turns"

const ref = (executionId: number, moment: string, tree: string) =>
  `refs/vibest/turns/ses_a/${executionId}/${moment} ${tree}`

describe("Turns", () => {
  it("reads which files are saved for each turn from the refs", () => {
    const saved = savedOf([ref(1, "after", "bb"), ref(1, "before", "aa"), ref(12, "before", "cc"), ""].join("\n"))

    assert.deepStrictEqual(
      [...saved],
      [
        [1, { after: "bb", before: "aa" }],
        [12, { before: "cc" }],
      ],
    )
  })

  it("finds the changes made between turns, not those of a turn or of going back", () => {
    const saved = savedOf(
      [
        ref(1, "before", "a0"),
        ref(1, "after", "a1"),
        ref(2, "before", "a1"),
        ref(2, "after", "a2"),
        ref(3, "before", "b0"),
        ref(3, "after", "b1"),
        ref(3, "back", "a1"),
      ].join("\n"),
    )

    const from = { executionId: 2, before: "a1" }

    assert.deepStrictEqual(outsideTurns(saved, from, "a1"), [["a2", "b0"]])
    assert.deepStrictEqual(outsideTurns(saved, from, "c0"), [
      ["a2", "b0"],
      ["a1", "c0"],
    ])
    assert.deepStrictEqual(outsideTurns(saved, { executionId: 3, before: "b0" }, "a1"), [])
  })

  it("without a turn, returns to the files from before the last going back", () => {
    const saved = savedOf(
      [
        ref(1, "before", "a0"),
        ref(1, "back", "a0"),
        ref(1, "undone", "a1"),
        ref(2, "before", "b0"),
        ref(2, "after", "b1"),
        ref(2, "back", "a0"),
        ref(2, "undone", "b2"),
        ref(3, "before", "a0"),
      ].join("\n"),
    )

    assert.deepStrictEqual(goalOf(saved, null), { turn: 2, tree: "b2", from: { executionId: 3, before: "a0" } })
    assert.deepStrictEqual(goalOf(saved, 2), { turn: 2, tree: "b0", from: { executionId: 2, before: "b0" } })
    assert.isUndefined(goalOf(savedOf(ref(1, "before", "a0")), null))
  })
})
