import fs from "node:fs/promises"

import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { HttpConnector } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { UserPlatform } from "@vibest/core/session/system-prompt"
import * as HcBun from "@vibest/herdr-core-sdk/bun"
import * as HerdrBun from "@vibest/herdr-sdk/bun"
import * as RexNode from "@vibest/runtime-rex/node"
import { UserUid } from "@vibest/schema/layout"
import { walkTrace } from "@vibest/util/walk-trace"
import { Duration, Effect, FileSystem, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import { removeEmptyDirectory } from "./empty-directory.ts"

const user = Layer.succeed(UserPlatform, {
  uid: process.getuid?.(),
  lstat: async (file) => {
    const st = await fs.lstat(file)

    return { symlink: st.isSymbolicLink(), directory: st.isDirectory(), uid: st.uid, mode: st.mode }
  },
})

const filesystem = Layer.effect(FileSystem.FileSystem, Effect.map(FileSystem.FileSystem, removeEmptyDirectory)).pipe(
  Layer.provide(BunServices.layer),
)

const tracedSpawner = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.map(ChildProcessSpawner.ChildProcessSpawner, (inner) =>
    ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        const started = Date.now()

        const name =
          command._tag === "StandardCommand"
            ? [command.command, ...command.args.map(String)].join(" ").replaceAll("\n", " ").slice(0, 200)
            : command._tag

        const handle = yield* inner.spawn(command)
        const spawned = Date.now() - started

        yield* handle.exitCode.pipe(
          Effect.exit,
          Effect.andThen(Effect.sync(() => walkTrace(`exec (spawned after ${spawned} ms) ${name}`, started))),
          Effect.forkDetach,
        )

        return handle
      }),
    ),
  ),
).pipe(Layer.provide(BunServices.layer))

export const services = Layer.mergeAll(
  BunServices.layer,
  tracedSpawner,
  filesystem,
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, globalThis.fetch),
  HerdrBun.layerSocketConnector,
  HcBun.layerSocketConnector,
  RexNode.layer,
  Layer.succeed(SocketConnector.Service, (endpoint) => BunSocket.makeNet({ path: endpoint })),
  Layer.succeed(UserUid, process.getuid?.()),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  user,
)

export const httpServer = (path: string) =>
  BunHttpServer.layerServer({ unix: path, idleTimeout: 0, gracefulShutdownTimeout: Duration.zero })
