import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Bus } from "@vibest/core/bus"
import { SQL_NAMES } from "@vibest/core/database/database"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { Archive } from "@vibest/core/session/archive"
import { Infos } from "@vibest/core/session/infos"
import { Sends } from "@vibest/core/session/sends"
import { services } from "@vibest/platform-bun/bun"
import { Effect, Layer } from "effect"

export { services }

export const memorySqlOnly = SqliteClient.layer({ filename: ":memory:", disableWAL: true, ...SQL_NAMES })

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
