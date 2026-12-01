import { assert, describe, it } from "@effect/vitest"

import { Identifier } from "../src/identifier.ts"

const GENERATED = /^[0-9a-f]{12}[0-9A-Za-z]{14}$/

describe("Identifier", () => {
  it("ascending ids sort by time and, within a millisecond, by call order", () => {
    const ids = Identifier.make()
    const made = [ids.ascending(1000), ids.ascending(1000), ids.ascending(1000), ids.ascending(1001)]

    for (const id of made) assert.match(id, GENERATED)
    assert.deepStrictEqual([...made].sort(), made)
  })

  it("descending ids sort newest first and, within a millisecond, last call first", () => {
    const ids = Identifier.make()
    const made = [ids.descending(1000), ids.descending(1000), ids.descending(1001)]

    for (const id of made) assert.match(id, GENERATED)
    assert.deepStrictEqual([...made].sort(), [made[2], made[1], made[0]])
  })

  it("encode matches OpenCode's layout: 6 big-endian bytes of time * 0x1000 + counter, then the suffix", () => {
    assert.strictEqual(Identifier.encode(false, 1, 1, "x"), "000000001001x")
    assert.strictEqual(Identifier.encode(true, 1, 1, ""), "ffffffffeffe")
  })
})
