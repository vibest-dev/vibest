import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { harnessLayer } from "@vibest/core/fakes/harnesses"
import { inertSecret } from "@vibest/core/fakes/secret"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Secret } from "@vibest/core/secret/secret"
import { WorktreeSetup } from "@vibest/core/worktree/setup"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import { Effect, FileSystem, Layer } from "effect"

const PROJECT = "prj_00000000000000000000000001"
const SESSION = Session.Id.make("ses_0123456789abABCDEFGHIJKLMN")

const setUp = (exitCode: number) =>
  Effect.gen(function* () {
    const home = yield* tempDirectory("vibest-setup-")
    const layout = yield* Layout.make(home)
    const { layer: spawner, calls } = FakeSpawner.make(() => ({ all: "installing\nno lockfile\n", exitCode }))

    const layer = WorktreeSetup.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          spawner,
          memoryBus,
          harnessLayer({ path: "/login/bin:/bin" }),
          Layer.succeed(Secret.Service, inertSecret),
          Layer.succeed(Layout, layout),
          Config.testLayer({ worktree: { setup: { [PROJECT]: "pnpm install" } } }),
        ),
      ),
    )

    const run = (projectId: string) =>
      WorktreeSetup.Service.use((setup) =>
        setup.run({ sessionId: SESSION, projectId, directory: "/wt/shop/ab12" }),
      ).pipe(Effect.provide(layer))

    return { run, calls, log: `${layout.sessionFolder(PROJECT, SESSION)}/setup.log` }
  })

describe("the setup command of a new worktree", () => {
  it.effect("runs in the worktree with the PATH agents get, and its output is kept in setup.log", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { run, calls, log } = yield* setUp(0)
      yield* run("prj_00000000000000000000000002")
      assert.lengthOf(calls, 0, "another project has none")
      yield* run(PROJECT)
      assert.deepStrictEqual(
        calls.map((call) => [call.line, call.cwd, call.env?.["PATH"]]),
        [["/bin/sh -c pnpm install", "/wt/shop/ab12", "/login/bin:/bin"]],
      )
      assert.strictEqual(yield* fs.readFileString(log), "installing\nno lockfile\n")
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )

  it.effect("a non-zero exit fails with the code, the command, the file and the last lines", () =>
    Effect.gen(function* () {
      const { run, log } = yield* setUp(3)
      const failed = yield* Effect.flip(run(PROJECT))
      assert.strictEqual(failed._tag, "SetupFailed")
      assert.include(failed.message, "the setup command exited 3: pnpm install")
      assert.include(failed.message, log)
      assert.isTrue(failed.message.endsWith("installing\nno lockfile"))
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )
})
