import { assert, describe, it } from "@effect/vitest"

import { Identifier } from "../src/identifier.ts"

describe("Identifier", () => {
  it("maps just the first 14 bytes to the existing alphabet modulo 62", () => {
    const bytes = Uint8Array.of(0, 9, 10, 35, 36, 61, 62, 63, 124, 186, 248, 249, 254, 255, 17)
    assert.strictEqual(Identifier.suffixOf(bytes), "09AZaz01000167")
  })

  it("encode matches OpenCode's layout: 6 big-endian bytes of time * 0x1000 + counter, then the suffix", () => {
    assert.strictEqual(Identifier.encode(false, 1, 1, "x"), "000000001001x")
    assert.strictEqual(Identifier.encode(true, 1, 1, ""), "ffffffffeffe")
  })
})
