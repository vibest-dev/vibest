import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import {
  GO_ENDPOINTS,
  GO_ERRORS,
  GO_OUTPUT_SCHEMAS,
  GO_PROTOCOL,
  GO_TYPES,
  OPENAPI_JSON,
  render,
  renderGo,
} from "@vibest/protocol/script/contract"

describe("contract", () => {
  it("openapi.json is what VibestApi generates", () => {
    assert.strictEqual(fs.readFileSync(OPENAPI_JSON, "utf8"), render(), "run pnpm --filter @vibest/protocol contract")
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

  it("go/sock/protocol.gen.go is the PROTOCOL of version.ts", () => {
    assert.strictEqual(
      fs.readFileSync(GO_PROTOCOL, "utf8"),
      renderGo().protocol,
      "run pnpm --filter @vibest/protocol contract",
    )
  })

  it("go/api/testdata/errors.jsonl holds one body of every error VibestApi declares", () => {
    assert.strictEqual(
      fs.readFileSync(GO_ERRORS, "utf8"),
      renderGo().errors,
      "run pnpm --filter @vibest/protocol contract",
    )
  })

  it("go/cli/testdata/output_schemas.json is the JSON Schema of every shape the CLI prints of its own", () => {
    assert.strictEqual(
      fs.readFileSync(GO_OUTPUT_SCHEMAS, "utf8"),
      renderGo().outputSchemas,
      "run pnpm --filter @vibest/protocol contract",
    )
  })
})
