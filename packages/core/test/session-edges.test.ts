import { assert, describe, it } from "@effect/vitest"
import { dedupePairs, type EdgeSpec, expandEdgeSpec, projectSessionRefs } from "@vibest/core/session/sql-edges"
import { Machine } from "@vibest/schema/machine"
import { Effect } from "effect"

const Spec = {
  Mutual: (spec: { readonly sessions: ReadonlyArray<string> }): EdgeSpec<string> => ({ type: "mutual", ...spec }),
  Directed: (spec: { readonly from: ReadonlyArray<string>; readonly to: ReadonlyArray<string> }): EdgeSpec<string> => ({
    type: "directed",
    ...spec,
  }),
  Chain: (spec: { readonly sessions: ReadonlyArray<string> }): EdgeSpec<string> => ({ type: "chain", ...spec }),
}

const pairs = (spec: EdgeSpec<string>) =>
  expandEdgeSpec(
    spec,
    (ref: string) => Effect.succeed(ref.toLowerCase()),
    (id) => id,
    (message) => Effect.fail(message),
  )

describe("projectSessionRefs ownership", () => {
  const self = { id: "uuid-local", name: "host" }

  const names = new Map([
    ["uuid-local", "host"],
    ["uuid-peer-c", "host"],
    ["uuid-peer-b", "box-b"],
  ])

  it("explicit self machineId becomes bare once", () => {
    assert.deepStrictEqual(projectSessionRefs([{ sessionId: "ses_1", machineId: "uuid-local" }], names, self), [
      { sessionId: "ses_1" },
    ])
  })

  it("a peer whose alias equals the local hostname keeps the alias, not bare ownership", () => {
    assert.deepStrictEqual(projectSessionRefs([{ sessionId: "ses_2", machineId: "uuid-peer-c" }], names, self), [
      { sessionId: "ses_2", machine: Machine.Name.make("host") },
    ])
  })

  it("unknown machineId stays as machineId", () => {
    assert.deepStrictEqual(projectSessionRefs([{ sessionId: "ses_3", machineId: "uuid-unknown" }], names, self), [
      { sessionId: "ses_3", machineId: "uuid-unknown" },
    ])
  })

  it("known peer presents as alias", () => {
    assert.deepStrictEqual(projectSessionRefs([{ sessionId: "ses_4", machineId: "uuid-peer-b" }], names, self), [
      { sessionId: "ses_4", machine: Machine.Name.make("box-b") },
    ])
  })
})

describe("edge expansion", () => {
  it("dedupePairs drops self-loops and repeated pairs, keeping first order", () => {
    assert.deepStrictEqual(
      dedupePairs(
        [
          ["a", "b"],
          ["a", "a"],
          ["a", "b"],
          ["b", "a"],
        ],
        (id) => id,
      ),
      [
        ["a", "b"],
        ["b", "a"],
      ],
    )
  })

  it.effect("Mutual links every distinct pair both ways and needs two distinct sessions", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* pairs(Spec.Mutual({ sessions: ["a", "b", "c", "B"] })), [
        ["a", "b"],
        ["a", "c"],
        ["b", "a"],
        ["b", "c"],
        ["c", "a"],
        ["c", "b"],
      ])
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Mutual({ sessions: ["a", "A"] }))),
        "give at least two distinct sessions",
      )
    }),
  )

  it.effect("Directed links each source to each target without self-loops, and refuses only self", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* pairs(Spec.Directed({ from: ["a", "b"], to: ["b", "c"] })), [
        ["a", "b"],
        ["a", "c"],
        ["b", "c"],
      ])
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Directed({ from: ["a"], to: ["A"] }))),
        "a session cannot target itself",
      )
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Directed({ from: ["a", "a"], to: ["a"] }))),
        "a session cannot target itself",
      )
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Directed({ from: [], to: ["a"] }))),
        "give at least one source and one target session",
      )
    }),
  )

  it.effect("Chain links neighbours in order and refuses a session next to itself", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* pairs(Spec.Chain({ sessions: ["a", "b", "c", "a", "b"] })), [
        ["a", "b"],
        ["b", "c"],
        ["c", "a"],
      ])
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Chain({ sessions: ["a", "b", "B"] }))),
        "a session cannot target itself",
      )
      assert.strictEqual(
        yield* Effect.flip(pairs(Spec.Chain({ sessions: ["a"] }))),
        "give at least two sessions for --chain",
      )
    }),
  )
})
