import { assert, describe, it } from "@effect/vitest"
import { importCheck, spawnDaemon } from "@vibest/client/client"
import { Layout } from "@vibest/schema/layout"
import { tempDirectory } from "@vibest/testkit/fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, FileSystem, Schedule } from "effect"

const atRoot = '[ "$(pwd -P)" = / ]'

describe("daemon children run from /, not the caller's directory", () => {
  it.effect("importCheck", () =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-cwd-")

      const failed = yield* importCheck(["sh", "-c", atRoot]).pipe(
        Effect.provideServiceEffect(Layout, Layout.make(home)),
      )

      assert.isUndefined(failed)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.live("spawnDaemon", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const home = yield* tempDirectory("vibest-cwd-")
      const out = `${home}/cwd`
      yield* spawnDaemon(["sh", "-c", `pwd -P > ${out}.tmp && mv ${out}.tmp ${out}`]).pipe(
        Effect.provideServiceEffect(Layout, Layout.make(home)),
      )

      const cwd = yield* fs
        .readFileString(out)
        .pipe(Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 100 }))

      assert.strictEqual(cwd.trim(), "/")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
