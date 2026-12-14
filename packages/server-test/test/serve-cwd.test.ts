import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { spawnServer } from "@vibest/client/client"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Schedule } from "effect"

describe("server children run from /, not the caller's directory", () => {
  it.live("spawnServer", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const home = yield* tempDirectory("vibest-cwd-")
      const out = `${home}/cwd`
      yield* spawnServer(["sh", "-c", `pwd -P > ${out}.tmp && mv ${out}.tmp ${out}`]).pipe(
        Effect.provideServiceEffect(Layout, Layout.make(home)),
      )

      const cwd = yield* fs
        .readFileString(out)
        .pipe(Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 100 }))

      assert.strictEqual(cwd.trim(), "/")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
