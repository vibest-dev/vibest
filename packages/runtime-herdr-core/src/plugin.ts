import { DEFAULT_SESSION, defaultSocketPath, Hc, SocketConnector } from "@vibest/herdr-core-sdk"
import * as VibestPlugin from "@vibest/plugin/builtin"
import { UserUid } from "@vibest/schema/layout"
import { Config, Effect, FileSystem, Option, Path, Stream } from "effect"

import { CALLER_ENV, terminalFrom } from "./caller.ts"
import * as Machines from "./machines.ts"
import { HcConnector, type HcTerminal, make, startHc } from "./terminal-runtime.ts"

const callerFor = (defaultSocket: string): VibestPlugin.Runtime.RuntimeCaller<HcTerminal> => ({
  env: CALLER_ENV,
  terminal: (env) => Effect.succeed(terminalFrom(env, defaultSocket)),
})

const set = (name: string) => Config.option(Config.String(name)).pipe(Config.map(Option.filter((v) => v !== "")))

const hcSession = Effect.gen(function* () {
  if (Option.isSome(yield* set("HC_SOCKET"))) return ""

  return Option.getOrElse(yield* set("HC_SESSION"), () => DEFAULT_SESSION)
})

export const plugin = Effect.gen(function* () {
  const connector = yield* SocketConnector
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const uid = yield* UserUid

  return VibestPlugin.Plugin.define({
    id: "vibest.runtime-herdr-core",
    effect: (context) =>
      Effect.gen(function* () {
        const socket = yield* defaultSocketPath(uid).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.orDie,
        )

        const session = yield* hcSession.pipe(Effect.orDie)

        const connect = (socketPath: string) =>
          Hc.make(socketPath).pipe(Effect.provideService(SocketConnector, connector))

        const home = yield* connect(socket)

        const startFix = startHc.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        )

        const definition = yield* make({
          socket,
          name: "herdr-core",
          caller: callerFor(socket),
          link: () =>
            home.hello.pipe(
              Effect.map((hello) => ({ core: hello.core.id, session })),
              Effect.orElseSucceed(() => undefined),
            ),
          ...(yield* Machines.locator(home, startFix)),
        }).pipe(
          Effect.provideService(HcConnector, { connect }),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        )

        const online = definition.events.pipe(
          Stream.filter((event) => event.type === "runtime" && event.status.status === "online"),
        )

        const runtime = {
          ...definition,
          events: Stream.merge(definition.events, Machines.mirrorEvents(home, online)),
        }

        yield* context.runtime.transform((editor) => editor.add(runtime))
        yield* Machines.mirror(context.environment, home, startFix, online)
      }),
  })
})
