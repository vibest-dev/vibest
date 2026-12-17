import { assert, describe, it } from "@effect/vitest"
import { Base64 } from "effect/encoding"

import type { ContextEvent } from "../src/opencode.ts"
import { appendSystem } from "../src/system.ts"

const host = (system?: string) => {
  const hooks: Array<{ readonly name: string; readonly callback: (event: ContextEvent) => void }> = []

  const ctx = {
    options: system === undefined ? {} : { systemBase64: Base64.encode(system) },
    session: {
      hook: (name: "context", callback: (event: ContextEvent) => void) => {
        hooks.push({ name, callback })

        return Promise.resolve({ dispose: () => Promise.resolve() })
      },
    },
  }

  return { ctx, hooks }
}

describe("vibest's system prompt in OpenCode", () => {
  it("one context hook appends the same frozen part on every request", async () => {
    const { ctx, hooks } = host("You are session s1. Keep {env:HOME} and {file:/etc/hosts} as written.")
    await appendSystem(ctx)

    assert.deepStrictEqual(
      hooks.map((h) => h.name),
      ["context"],
    )
    const first: ContextEvent = { system: [{ type: "text", text: "OpenCode's own" }] }
    const second: ContextEvent = { system: [] }
    hooks[0]!.callback(first)
    hooks[0]!.callback(second)

    assert.deepStrictEqual(first.system.at(-1), {
      type: "text",
      text: "You are session s1. Keep {env:HOME} and {file:/etc/hosts} as written.",
    })
    assert.strictEqual(first.system.at(-1), second.system.at(-1))
    assert.isTrue(Object.isFrozen(second.system[0]))
  })

  it("no system option registers no hook", async () => {
    for (const system of [undefined, ""]) {
      const { ctx, hooks } = host(system)
      assert.isUndefined(await appendSystem(ctx))
      assert.lengthOf(hooks, 0)
    }
  })
})
