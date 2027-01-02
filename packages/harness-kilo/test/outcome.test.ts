import { assert, describe, it } from "@effect/vitest"

import type { Message } from "../src/kilo.ts"
import { failedBy, outcomeOf } from "../src/outcome.ts"

const message = (id: string, role: string, finish?: string): Message => ({
  info: { id, role, ...(finish !== undefined && { finish }) },
  parts: [],
})

describe("how a Kilo turn ended", () => {
  it("is failed while the last answer has no result yet, with the status a usage limit is told by", () => {
    for (const statusCode of [400, 429]) {
      const errored = failedBy({ name: "APIError", data: { message: "no", statusCode } })
      const messages = [message("u", "user"), message("a", "assistant")]

      assert.deepStrictEqual(outcomeOf(messages, "u", errored), { failure: "no", status: statusCode })
    }
  })

  it("is completed when a later answer completed, after the conversation was too long and compacted", () => {
    const errored = failedBy({ name: "ContextOverflowError" })
    const messages = [message("u", "user"), message("a", "assistant"), message("b", "assistant", "stop")]

    assert.isUndefined(outcomeOf(messages, "u", errored))
  })
})
