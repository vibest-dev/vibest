import { Redact } from "@vibest/core/secret/redact"
import { Hash } from "effect"
import { assert, describe, it } from "vitest"

const hash = (value: string) => (Hash.string(value) >>> 0).toString(16).padStart(8, "0")

const redact = (content: string) => {
  const replaced = Redact.replaceKnown(content, known)

  return Redact.redactUnvaulted(replaced, hash)
}

const known = [
  { name: "stripe-key", value: "sk_live_known_value_123456" },
  { name: "auth/openai", value: "sk-openai-known-key-0000000000" },
]

const env = [
  "STRIPE=sk_live_known_value_123456",
  "OPENAI=sk-openai-known-key-0000000000",
  "UNKNOWN=sk-unvaulted-AbCdEfGhIjKlMnOpQrSt",
  'QUOTED="sk-unvaulted-QuOtEdAbCdEfGhIjKlMn"',
  "URL=https://example.com/some/long/path",
  "PORT=3000",
  "NAME=production-database",
  "",
].join("\n")

describe("Redact", () => {
  it("replaces known values by name and unvaulted secret-like values by hash, leaving ordinary values", () => {
    const read = redact(env)
    const lines = read.split("\n")

    assert.strictEqual(lines[0], "STRIPE=<vibest-secret:stripe-key>")
    assert.strictEqual(lines[1], "OPENAI=<vibest-secret:auth/openai>")
    assert.match(lines[2]!, /^UNKNOWN=<vibest-secret:UNVAULTED:sha256:[a-f0-9]{8}>$/)
    assert.match(lines[3]!, /^QUOTED="<vibest-secret:UNVAULTED:sha256:[a-f0-9]{8}>"$/)
    assert.deepStrictEqual(lines.slice(4), [
      "URL=https://example.com/some/long/path",
      "PORT=3000",
      "NAME=production-database",
      "",
    ])
  })

  it("round-trips: what read shows writes back to the same file", () => {
    const read = redact(env)
    const values = new Map(known.map(({ name, value }) => [name, value]))
    const named = Redact.restore(read, (name) => values.get(name))
    const restored = Redact.restoreUnvaulted(named.content, Redact.unvaultedValues(env), hash)

    assert.deepStrictEqual(named.missing, [])
    assert.deepStrictEqual(restored.unmatched, [])
    assert.strictEqual(restored.content, env)
  })

  it("reports placeholders it cannot restore", () => {
    const named = Redact.restore("A=<vibest-secret:absent>\nB=<vibest-secret:auth/x>", () => undefined)

    assert.deepStrictEqual(named.missing, ["absent", "auth/x"])

    const unvaulted = Redact.restoreUnvaulted(
      "C=<vibest-secret:UNVAULTED:sha256:00000000>",
      Redact.unvaultedValues("C=other"),
      hash,
    )

    assert.deepStrictEqual(unvaulted.unmatched, ["00000000"])
  })
})
