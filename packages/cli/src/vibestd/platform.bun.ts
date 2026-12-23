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
import { Cause, Duration, Effect, FileSystem, Layer, Stdio, Stream } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"

import { removeEmptyDirectory } from "./empty-directory.ts"
import { sqliteFiles } from "./sqlite-file.bun.ts"

const readOnDemand = (handle: fs.FileHandle) =>
  Effect.flatMap(
    Effect.promise(() => handle.read(Buffer.alloc(4096)).catch(() => ({ bytesRead: 0, buffer: Buffer.alloc(0) }))),
    ({ bytesRead, buffer }) =>
      bytesRead === 0 ? Cause.done() : Effect.succeed([buffer.subarray(0, bytesRead)] as const),
  )

const terminalUntilGone = Stream.scoped(
  Stream.fromPull(
    Effect.map(
      Effect.acquireRelease(
        Effect.promise(() => fs.open("/dev/stdin")),
        (handle) => Effect.promise(() => handle.close()),
      ),
      readOnDemand,
    ),
  ),
)

const unrefStdio = Layer.effect(
  Stdio.Stdio,
  Effect.map(Stdio.Stdio, (bun) =>
    Stdio.make({
      ...bun,
      stdin: Stream.suspend(() =>
        process.stdin.isTTY
          ? terminalUntilGone
          : Stream.ensuring(
              bun.stdin,
              Effect.sync(() => process.stdin.unref?.()),
            ),
      ),
    }),
  ),
).pipe(Layer.provide(BunServices.layer))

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

export const services = Layer.mergeAll(
  BunServices.layer,
  filesystem,
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, globalThis.fetch),
  unrefStdio,
  HerdrBun.layerSocketConnector,
  HcBun.layerSocketConnector,
  RexNode.layer,
  Layer.succeed(SocketConnector.Service, (endpoint) => BunSocket.makeNet({ path: endpoint })),
  Layer.succeed(UserUid, process.getuid?.()),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  sqliteFiles,
  user,
)

export const httpServer = (path: string) =>
  BunHttpServer.layerServer({ unix: path, idleTimeout: 0, gracefulShutdownTimeout: Duration.zero })
