import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"

import { ConfigFile } from "../src/config-file.ts"

describe("ConfigFile", () => {
  it("still reads a vibest.json that has keys vibest no longer knows", () => {
    const file = {
      defaultHarness: "pi",
      tcpListener: false,
      cloneDirectory: "~/src",
      updateCheck: false,
      logLevel: "debug",
      modelsUrl: "http://127.0.0.1:1",
      machineKind: "server",
    }

    assert.deepStrictEqual(Schema.decodeUnknownSync(ConfigFile)(file), { defaultHarness: "pi" })
  })
})
