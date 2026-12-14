import * as VibestPlugin from "@vibest/plugin/builtin"
import { Config, Effect, FileSystem, Option, Path } from "effect"

import { RexConnector } from "./client.ts"
import { make } from "./terminal-runtime.ts"

const set = (name: string) => Config.option(Config.String(name)).pipe(Config.map(Option.filter((v) => v !== "")))

export const plugin = Effect.gen(function* () {
  const connector = yield* RexConnector
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { platform, home, uid } = connector.host

  const socketPath = Effect.gen(function* () {
    const socket = yield* set("REX_SOCKET")

    if (Option.isSome(socket)) return socket.value
    const server = Option.getOrUndefined(yield* set("REX_SERVER"))

    if (server?.startsWith("unix://")) return decodeURIComponent(server.slice("unix://".length))

    if (platform === "darwin") return path.join(home, "Library", "Application Support", "rex", "server.sock")

    return path.join(
      Option.getOrElse(yield* set("XDG_RUNTIME_DIR"), () => `/run/user/${uid}`),
      "rex",
      "server.sock",
    )
  })

  return VibestPlugin.Plugin.define({
    id: "vibest.runtime-rex",
    effect: (context) =>
      Effect.gen(function* () {
        const socket = yield* socketPath.pipe(Effect.orDie)
        const shell = Option.getOrElse(yield* set("SHELL").pipe(Effect.orDie), () => "/bin/sh")

        const definition = yield* make({ socket, shell }).pipe(
          Effect.provideService(RexConnector, connector),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        )

        yield* context.runtime.transform((editor) => editor.add(definition))
      }),
  })
})
