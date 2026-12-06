import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { GENERATED_RS, OPENAPI_JSON, render, renderRust } from "@vibest/protocol/script/contract"

describe("contract", () => {
  it("openapi.json is what VibestApi generates", () => {
    assert.strictEqual(fs.readFileSync(OPENAPI_JSON, "utf8"), render(), "run pnpm --filter @vibest/protocol contract")
  })

  it("crates/vibest-api/src/types/generated.rs is what VibestApi generates", () => {
    assert.strictEqual(
      fs.readFileSync(GENERATED_RS, "utf8"),
      renderRust(),
      "run pnpm --filter @vibest/protocol contract",
    )
  })
})
