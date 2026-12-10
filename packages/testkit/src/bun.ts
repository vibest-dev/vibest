import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Bus } from "@vibest/core/bus"
import { SQL_NAMES } from "@vibest/core/database/database"
import { HandoffPort } from "@vibest/core/dispatch/handoff-port"
import { Archive } from "@vibest/core/session/archive"
import { Sends } from "@vibest/core/session/sends"
import { Summaries } from "@vibest/core/session/summaries"
import { services } from "@vibest/platform-bun/bun"
import { Effect, Layer } from "effect"

export { services }

export const memorySqlite = SqliteClient.layer({ filename: ":memory:", disableWAL: true, ...SQL_NAMES })

export const memoryBus = Bus.layer.pipe(Layer.provide(memorySqlite))

const noSessions = Effect.die(new Error("this test has no sessions"))

export const memoryPluginHost = Layer.mergeAll(
  memoryBus,
  Layer.succeed(Summaries.Service, {
    list: () => Effect.succeed([]),
    get: () => Effect.succeed(undefined),
    sentIn: () => Effect.succeed(0),
  }),
  Layer.succeed(Sends.Service, {
    send: () => noSessions,
    permit: () => noSessions,
    admit: () => noSessions,
    relay: () => noSessions,
  }),
  Layer.succeed(Archive.Service, {
    archive: () => noSessions,
    stop: () => noSessions,
    finishArchive: () => noSessions,
  }),
  HandoffPort.layer,
)
