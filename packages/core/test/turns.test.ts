import { assert, describe, it } from "@effect/vitest"
import { blockedBy, goalOf, outsideTurns, recordOf, savedOf } from "@vibest/core/session/turns"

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

    assert.deepStrictEqual(goalOf(saved, null), {
      turn: 2,
      tree: "b2",
      returning: true,
      from: { executionId: 3, before: "a0" },
    })
    assert.deepStrictEqual(goalOf(saved, 2), {
      turn: 2,
      tree: "b0",
      returning: false,
      from: { executionId: 2, before: "b0" },
    })
    assert.isUndefined(goalOf(savedOf(ref(1, "before", "a0")), null))
  })

  it("leaves a file alone when something unsaved stands in its place or above it", () => {
    const loose = new Set(["data/cache.db", "logs", "node_modules/a/b.js", "nested/"])
    const files = ["a.txt", "data", "logs/old.txt", "logs2/old.txt", "nested", "nested/a.txt", "node_modules/a/b.js"]
    assert.deepStrictEqual(blockedBy(loose, files), ["data", "logs/old.txt", "nested", "nested/a.txt"])
  })

  it("keeps the files from before the last going back, and those from before an earlier one it replaces", () => {
    const turn = [ref(1, "before", "a0"), ref(1, "after", "a1"), ref(2, "before", "a1"), ref(2, "after", "a2")]
    const wentBack = [...turn, ref(2, "back", "b1"), ref(2, "undone", "c1")]
    const from = { executionId: 1, before: "a0" }
    const before = { turn: 1, tree: "a0", returning: false, from }
    const returning = { turn: 2, tree: "c1", returning: true, from }

    const recorded = (refs: ReadonlyArray<string>, goal: typeof before, now: string) => {
      const { older, returned, before, after } = recordOf(savedOf(refs.join("\n")), goal, now)

      return [older, returned, Object.entries(before), Object.entries(after("b2"))]
    }

    assert.deepStrictEqual(recorded(turn, before, "c1"), [undefined, false, [["undone", "c1"]], [["back", "b2"]]])
    assert.deepStrictEqual(recorded(wentBack, before, "b1"), [undefined, false, [["undone", "c1"]], [["back", "b2"]]])
    assert.deepStrictEqual(recorded(wentBack, before, "c2"), [
      "c1",
      false,
      [
        ["undone", "c2"],
        ["undone-c1", "c1"],
      ],
      [["back", "b2"]],
    ])
    assert.deepStrictEqual(recorded(wentBack, returning, "b1"), [
      undefined,
      true,
      [["undone", "c1"]],
      [
        ["back", null],
        ["undone", null],
      ],
    ])
    assert.deepStrictEqual(recorded(wentBack, returning, "c2"), [
      undefined,
      false,
      [["undone", "c2"]],
      [["back", null]],
    ])
  })
})
