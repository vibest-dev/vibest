import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Path, Schema } from "effect"

import { setting } from "../src/config-file.ts"
import { Layout } from "../src/layout.ts"

const withFile = (text: string | undefined) =>
  Layer.mergeAll(
    FileSystem.layerNoop(text === undefined ? {} : { readFileString: () => Effect.succeed(text) }),
    Layout.layer.pipe(
      Layer.provide(Path.layer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ VIBEST_HOME: "/home/vibest" }))),
    ),
  )

const logLevel = (text: string | undefined) =>
  setting("logLevel", (value) => Schema.decodeUnknownSync(Schema.Json)(JSON.parse(value))).pipe(
    Effect.provide(withFile(text)),
  )

describe("setting", () => {
  it.effect(
    "reads one key and ignores keys the schema does not know, such as the removed tcpListener and cloneDirectory",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* logLevel(JSON.stringify({ logLevel: "debug", tcpListener: false, cloneDirectory: "~/src", later: 1 })),
          "debug",
        )
      }),
  )

  it.effect("is undefined when the file is missing, unreadable as JSON, or the value has the wrong type", () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* logLevel(undefined))
      assert.isUndefined(yield* logLevel("{ not json"))
      assert.isUndefined(yield* logLevel(JSON.stringify({ logLevel: 1 })))
    }),
  )
})
