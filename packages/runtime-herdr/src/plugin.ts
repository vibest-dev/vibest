import { SocketConnector } from "@vibest/herdr-sdk"
import * as VibestPlugin from "@vibest/plugin/builtin"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { CALLER_ENV, readyFrom, targetFrom, terminalFrom } from "./caller.ts"
import * as Machines from "./machines.ts"
import * as Mirror from "./mirror.ts"
import { HerdrPool } from "./pool.ts"
import { fromPool, type HerdrTerminal } from "./terminal-runtime.ts"

export const plugin = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const connector = yield* SocketConnector
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const caller: VibestPlugin.Runtime.RuntimeCaller<HerdrTerminal> = {
    env: CALLER_ENV,
    terminal: (env) => terminalFrom(env).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
    ready: (env) => readyFrom(env).pipe(Effect.provideService(SocketConnector, connector)),
    missing: "this pane's herdr session could not be named; run vibest outside herdr",
    target: targetFrom,
  }

  return VibestPlugin.Plugin.define({
    id: "vibest.runtime-herdr",
    effect: (context) =>
      Effect.gen(function* () {
        const pool = Context.get(yield* Layer.build(HerdrPool.layer), HerdrPool)
        const cli = Machines.cliOf(spawner)

        const definition = yield* fromPool({
          pool,
          spawner,
          scope: yield* Effect.scope,
          caller,
          link: () => Machines.link(pool),
          locate: (remote, sessions) => Machines.locate(cli, remote, sessions),
        })

        yield* context.runtime.transform((editor) => editor.add(definition))
        yield* Mirror.mirror(context.environment, cli)
      }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(SocketConnector, connector),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      ),
  })
})
