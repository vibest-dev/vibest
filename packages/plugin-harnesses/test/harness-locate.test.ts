import fs from "node:fs/promises"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { PlatformNode } from "@vibest/core/effect/platform"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness } from "@vibest/core/harness"
import { pi } from "@vibest/plugin-harnesses"
import { VibestCommand } from "@vibest/schema/layout"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"

const fileExecutable = Layer.succeed(PlatformNode.FileExecutable, (file) =>
  Effect.promise(() =>
    fs.access(file, fs.constants.X_OK).then(
      () => true,
      () => false,
    ),
  ),
)

describe("Harness.available checks regular executable files on PATH via X_OK", () => {
  it.effect(
    "a harness is available only through a file on PATH this user may execute, not a plain file, a directory or a file executable only by others",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vibest-path-" })
        const binary = path.join(dir, pi.binary)

        const available = Effect.flatMap(Harness.Service, (harness) => harness.available("pi")).pipe(
          Effect.provide(
            Harness.layer.pipe(
              Layer.provide(memoryBus),
              Layer.provide(harnessesLayer([pi])),
              Layer.provide(BunServices.layer),
              Layer.provide(fileExecutable),
              Layer.provide(Layer.succeed(VibestCommand, ["vibest"])),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ HOME: "/nowhere", PATH: dir, SHELL: "/usr/bin/false" }),
                ),
              ),
            ),
          ),
        )

        yield* fs.makeDirectory(binary)
        assert.isFalse(yield* available)
        yield* fs.remove(binary, { recursive: true })
        yield* fs.writeFileString(binary, "#!/bin/sh\n")
        yield* fs.chmod(binary, 0o644)
        assert.isFalse(yield* available)
        yield* fs.chmod(binary, 0o645)
        assert.isFalse(yield* available)
        yield* fs.chmod(binary, 0o755)
        assert.isTrue(yield* available)
      }).pipe(Effect.provide(BunServices.layer)),
  )
})
