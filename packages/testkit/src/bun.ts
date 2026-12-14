import fs from "node:fs/promises"

import { BunHttpServer, BunServices } from "@effect/platform-bun"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { HttpConnector } from "@vibest/client/client"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { Bus } from "@vibest/core/bus"
import { SQL_NAMES } from "@vibest/core/database/database"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { Archive } from "@vibest/core/session/archive"
import { Infos } from "@vibest/core/session/infos"
import { Sends } from "@vibest/core/session/sends"
import { UserPlatform } from "@vibest/core/session/system-prompt"
import { UserUid } from "@vibest/schema/layout"
import { Duration, Effect, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"

export const services = Layer.mergeAll(
  BunServices.layer,
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, globalThis.fetch),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  Layer.succeed(UserUid, process.getuid?.()),
  Layer.succeed(UserPlatform, {
    uid: process.getuid?.(),
    lstat: async (file) => {
      const st = await fs.lstat(file)

      return { symlink: st.isSymbolicLink(), directory: st.isDirectory(), uid: st.uid, mode: st.mode }
    },
  }),
)

export const memorySqlOnly = SqliteClient.layer({ filename: ":memory:", disableWAL: true, ...SQL_NAMES })

export const httpServer = (path: string) =>
  BunHttpServer.layerServer({ unix: path, idleTimeout: 0, gracefulShutdownTimeout: Duration.zero })

export const memorySqlite = Layer.merge(memorySqlOnly, fakeRandom)

export const memoryBus = Bus.layer.pipe(Layer.provide(memorySqlite))

const noSessions = Effect.die(new Error("this test has no sessions"))

export const memoryPluginHost = Layer.mergeAll(
  memoryBus,
  Layer.succeed(Infos.Service, {
    list: () => Effect.succeed([]),
    statuses: () => Effect.succeed({}),
    get: () => noSessions,
    result: () => noSessions,
    status: () => noSessions,
    sentIn: () => Effect.succeed(0),
  }),
  Layer.succeed(Sends.Service, {
    send: () => noSessions,
    admit: () => noSessions,
    relay: () => noSessions,
  }),
  Layer.succeed(Archive.Service, {
    archive: () => noSessions,
    stop: () => noSessions,
    finishArchive: () => noSessions,
  }),
  Layer.succeed(Dispatch.Service, { run: () => noSessions, handoff: () => noSessions }),
)
