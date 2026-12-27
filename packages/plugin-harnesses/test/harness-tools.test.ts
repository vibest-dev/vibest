import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { HarnessTools } from "@vibest/schema/harness-tools"
import { Schema } from "effect"

const Examples = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ harness: Schema.String, toolName: Schema.String, input: Schema.Json, output: Schema.Json }),
  ),
)

const examples = Schema.decodeUnknownSync(Examples)(
  fs.readFileSync(new URL("fixtures/harness-tools.json", import.meta.url), "utf8"),
)

describe("the questions, plans and to-dos of each program", () => {
  it("there is an example of each tool, and its type holds all of it", () => {
    for (const { harness, toolName, input, output } of examples) {
      const tool = HarnessTools.toolOf(harness, toolName)
      const name = `${harness} ${toolName}`
      assert.isDefined(tool, name)

      if (tool?.input) assert.deepStrictEqual(Schema.decodeUnknownSync(tool.input)(input), input, name)

      if (tool?.output) assert.deepStrictEqual(Schema.decodeUnknownSync(tool.output)(output), output, name)
      else assert.isNull(output, name)
    }
  })
})
