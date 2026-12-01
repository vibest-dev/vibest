import os from "node:os"

import { Kind, MACHINE_KIND_ENV, probeMachineKind } from "@vibest/server/machine/kind"
import { Effect, FileSystem, Layer } from "effect"
import { ChildProcessSpawner } from "effect/process"

export const layer = Layer.effect(
  Kind.HostKind,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    return {
      detect: probeMachineKind({
        platform: os.platform(),
        release: os.release(),
        envKind: process.env[MACHINE_KIND_ENV],
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    }
  }),
)
