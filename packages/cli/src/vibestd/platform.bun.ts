import fs from "node:fs/promises"

import { BunHttpServer, BunServices, BunSocket } from "@effect/platform-bun"
import { HttpConnector } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { PlatformNode } from "@vibest/core/effect/platform"
import { UserPlatform } from "@vibest/core/session/system-prompt"
import * as HcBun from "@vibest/herdr-core-sdk/bun"
import * as HerdrBun from "@vibest/herdr-sdk/bun"
import * as RexNode from "@vibest/runtime-rex/node"
import { UserUid } from "@vibest/schema/layout"
import { Duration, Effect, FileSystem, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"

import { removeEmptyDirectory } from "./empty-directory.ts"
import { sqliteFiles } from "./sqlite.bun.ts"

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

const fileExecutable = Layer.succeed(PlatformNode.FileExecutable, (file) =>
  Effect.promise(() =>
    fs.access(file, fs.constants.X_OK).then(
      () => true,
      () => false,
    ),
  ),
)

export const services = Layer.mergeAll(
  BunServices.layer,
  filesystem,
  fileExecutable,
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, globalThis.fetch),
  HerdrBun.layerSocketConnector,
  HcBun.layerSocketConnector,
  HcBun.layerSocketHost,
  RexNode.layer,
  Layer.succeed(SocketConnector.Service, (endpoint) => BunSocket.makeNet({ path: endpoint })),
  Layer.succeed(UserUid, process.getuid?.()),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  user,
  sqliteFiles,
)

export const httpServer = (path: string) =>
  BunHttpServer.layerServer({ unix: path, idleTimeout: 0, gracefulShutdownTimeout: Duration.zero })
