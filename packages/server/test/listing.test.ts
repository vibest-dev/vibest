import { assert, describe, it } from "@effect/vitest"
import { taskForLs } from "@vibest/server/listing"

describe("List", () => {
  it("cuts a task past 500 characters to 499 and an ellipsis, and keeps a shorter one whole", () => {
    assert.strictEqual(taskForLs("e".repeat(500)), "e".repeat(500))
    assert.strictEqual(taskForLs("p".repeat(501)), `${"p".repeat(499)}…`)
    assert.isNull(taskForLs(null))
  })
})
