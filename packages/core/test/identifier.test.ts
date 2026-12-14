import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import { identifierSequence } from "../src/identifier.ts"

const source = (draw: (size: number) => Uint8Array) => Layer.succeed(SecureRandom.SecureRandom, SecureRandom.make(draw))

describe("generated identifiers", () => {
  it.effect("orders each sequence independently and draws exactly 14 bytes per execution", () => {
    const sizes: number[] = []

    const random = source((size) => {
      sizes.push(size)

      return new Uint8Array(size).fill(255)
    })

    return Effect.gen(function* () {
      const ascending = yield* identifierSequence("ascending")
      const descending = yield* identifierSequence("descending")
      const same = ascending(1000)
      assert.deepStrictEqual(sizes, [])
      const up = [yield* same, yield* same, yield* same, yield* ascending(1001)]
      const down = [yield* descending(1000), yield* descending(1000), yield* descending(1001)]

      for (const id of [...up, ...down]) assert.match(id, /^[0-9a-f]{12}[0-9A-Za-z]{14}$/)
      assert.deepStrictEqual([...up].sort(), up)
      assert.deepStrictEqual([...down].sort(), [...down].reverse())
      assert.strictEqual(up[0], "0000003e800177777777777777")
      assert.strictEqual(up[3], "0000003e900177777777777777")
      assert.strictEqual(down[0], "ffffffc17ffe77777777777777")
      assert.deepStrictEqual(sizes, [14, 14, 14, 14, 14, 14, 14])
    }).pipe(Effect.provide(random))
  })

  it.effect("an entropy defect still consumes the reserved counter", () => {
    let failed = false

    const random = source((size) => {
      if (failed) return new Uint8Array(size)
      failed = true
      throw new Error("entropy unavailable")
    })

    return Effect.gen(function* () {
      const allocate = yield* identifierSequence("ascending")
      assert.isTrue(Exit.isFailure(yield* Effect.exit(allocate(1))))
      assert.strictEqual(yield* allocate(1), "00000000100200000000000000")
    }).pipe(Effect.provide(random))
  })
})
