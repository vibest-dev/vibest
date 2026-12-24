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
import type { ConfigWorktree } from "@vibest/schema/config/worktree"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import { Effect, FileSystem, Layer } from "effect"

const PROJECT = "prj_00000000000000000000000001"
const SESSION = Session.Id.make("ses_0123456789abABCDEFGHIJKLMN")

const checkoutWith = (
  config: string | undefined,
  { exitCode = 0, personal = {} }: { readonly exitCode?: number; readonly personal?: ConfigWorktree.Info } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const checkout = yield* tempDirectory("vibest-setup-repo-")
    const file = `${checkout}/.vibest/vibest.json`

    if (config !== undefined) {
      yield* fs.makeDirectory(`${checkout}/.vibest`)
      yield* fs.writeFileString(file, config)
    }

    const layout = yield* Layout.make(yield* tempDirectory("vibest-setup-home-"))
    const { layer: spawner, calls } = FakeSpawner.make(() => ({ all: "installing\nno lockfile\n", exitCode }))

    const layer = WorktreeSetup.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          spawner,
          memoryBus,
          harnessLayer({ path: "/login/bin:/bin" }),
          Layer.succeed(Secret.Service, inertSecret),
          Layer.succeed(Layout, layout),
          Config.testLayer({ worktree: personal }),
        ),
      ),
    )

    const run = WorktreeSetup.Service.use((setup) =>
      setup.run({ sessionId: SESSION, projectId: PROJECT, checkout, directory: "/wt/shop/ab12" }),
    ).pipe(Effect.provide(layer))

    return { run, calls, file, log: `${layout.sessionFolder(PROJECT, SESSION)}/setup.log` }
  })

describe("the setup command of a new worktree", () => {
  it.effect("comes from the checkout, runs in the worktree with the PATH agents get, and leaves its output", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem

      const { run, calls, log } = yield* checkoutWith(`{
        // other keys do not count here
        "concurrency": "four",
        "worktree": { "directory": "/elsewhere", "setup": "pnpm install", },
      }`)

      yield* run
      assert.deepStrictEqual(
        calls.map((call) => [call.line, call.cwd, call.env?.["PATH"]]),
        [["/bin/sh -c pnpm install", "/wt/shop/ab12", "/login/bin:/bin"]],
      )
      assert.strictEqual(yield* fs.readFileString(log), "installing\nno lockfile\n")
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )

  it.effect("a non-zero exit fails with the code, the command, the log and the last lines", () =>
    Effect.gen(function* () {
      const { run, log } = yield* checkoutWith('{ "worktree": { "setup": "pnpm install" } }', { exitCode: 3 })
      const { message } = yield* Effect.flip(run)
      assert.include(message, "the setup command exited 3: pnpm install")
      assert.include(message, log)
      assert.isTrue(message.endsWith("installing\nno lockfile"))
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )

  it.effect("the person's command runs when the repository names none, and the repository's goes before it", () =>
    Effect.gen(function* () {
      const personal = { setup: "make setup" }

      for (const [config, expected] of [
        [undefined, "/bin/sh -c make setup"],
        ['{ "worktree": {} }', "/bin/sh -c make setup"],
        ['{ "worktree": { "setup": "pnpm install" } }', "/bin/sh -c pnpm install"],
        ['{ "worktree": { "setup": "" } }', ""],
      ] as const) {
        const { run, calls } = yield* checkoutWith(config, { personal })
        yield* run
        assert.strictEqual(calls.map((call) => call.line).join("\n"), expected)
      }

      const { run, calls } = yield* checkoutWith(undefined)
      yield* run
      assert.lengthOf(calls, 0)
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )

  it.effect("a broken file in the repository fails, names the file and does not run the person's command", () =>
    Effect.gen(function* () {
      for (const setup of ['"pnpm install', '["pnpm install"]']) {
        const { run, calls, file } = yield* checkoutWith(`{ "worktree": { "setup": ${setup} } }`, {
          personal: { setup: "make setup" },
        })

        const { message } = yield* Effect.flip(run)
        assert.isTrue(message.startsWith(`${file}: `), message)
        assert.lengthOf(calls, 0)
      }
    }).pipe(Effect.scoped, Effect.provide([BunFileSystem.layer, BunPath.layer])),
  )
})
