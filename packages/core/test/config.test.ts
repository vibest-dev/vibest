import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"

describe("Config", () => {
  it("accepts a positive whole message limit and names invalid values while restoring the default", () => {
    const valid = Config.merge(Config.empty, { kind: "text", text: '{"maxMessagesPerTurn":1}' })
    assert.strictEqual(valid.maxMessagesPerTurn, 1)
    assert.isEmpty(valid.problems)
    assert.strictEqual(Config.merge(valid, { kind: "text", text: "{}" }).maxMessagesPerTurn, 3)

    for (const value of [0, -1, 1.5, "2", null, true]) {
      const text = JSON.stringify({ maxMessagesPerTurn: value, defaultVibestAgent: "general" })
      const loaded = Config.merge(valid, { kind: "text", text })
      assert.strictEqual(loaded.maxMessagesPerTurn, 3)
      assert.strictEqual(loaded.defaultVibestAgent, "general")
      assert.match(loaded.problems.join(), /maxMessagesPerTurn: expected a positive integer/)
    }
  })

  it("a broken key or an unreadable file keeps the last valid value of each key", () => {
    const valid = Config.merge(Config.empty, {
      kind: "text",
      text: '{ "plugins": ["./a.ts"], "concurrency": [{ "max": 2 }], "defaultVibestHarness": "pi", "defaultVibestAgent": "general" }',
    })

    const brokenKey = Config.merge(valid, { kind: "text", text: '{ "plugins": 4, "concurrency": [{ "max": 3 }] }' })

    assert.deepStrictEqual(brokenKey.plugins, ["./a.ts"])
    assert.deepStrictEqual(brokenKey.concurrency, [{ max: 3 }])
    assert.isTrue(brokenKey.problems.some((problem) => problem.includes("last valid list is kept")))
    assert.strictEqual(brokenKey.defaultVibestHarness, undefined)
    assert.strictEqual(
      Config.merge(valid, { kind: "text", text: '{ "defaultVibestHarness": "" }' }).defaultVibestHarness,
      "pi",
    )
    assert.strictEqual(
      Config.merge(valid, { kind: "text", text: '{ "defaultVibestAgent": 1 }' }).defaultVibestAgent,
      "general",
    )

    const unparsable = Config.merge(valid, { kind: "text", text: "{ /* never" })

    assert.deepStrictEqual(unparsable.plugins, ["./a.ts"])
    assert.strictEqual(unparsable.defaultVibestHarness, "pi")
    assert.strictEqual(unparsable.unreadable, "unclosed comment")
    assert.deepStrictEqual(Config.merge(valid, { kind: "missing" }), Config.empty)
  })
})
