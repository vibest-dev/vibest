import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import {
  GENERATED_RS,
  GO_ENDPOINTS,
  GO_TYPES,
  OPENAPI_JSON,
  render,
  renderGo,
  renderRust,
} from "@vibest/protocol/script/contract"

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

  it("go/api/types.gen.go is what VibestApi generates", () => {
    assert.strictEqual(
      fs.readFileSync(GO_TYPES, "utf8"),
      renderGo().types,
      "run pnpm --filter @vibest/protocol contract",
    )
  })

  it("go/cli/endpoints.gen.go is what openapi.json's x-cli generates", () => {
    assert.strictEqual(
      fs.readFileSync(GO_ENDPOINTS, "utf8"),
      renderGo().endpoints,
      "run pnpm --filter @vibest/protocol contract",
    )
  })
})
