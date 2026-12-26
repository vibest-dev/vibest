import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Archive } from "@vibest/core/session/archive"
import { Infos } from "@vibest/core/session/infos"
import { Sends } from "@vibest/core/session/sends"
import { Effect, Layer } from "effect"

const noSessions = Effect.die(new Error("this test has no sessions"))

export const memoryPluginHost = Layer.mergeAll(
  memoryBus,
  Layer.succeed(Infos.Service, {
    list: () => Effect.succeed([]),
    statuses: () => Effect.succeed({}),
    get: () => noSessions,
    result: () => noSessions,
    status: () => noSessions,
    lastStatus: () => noSessions,
    sentIn: () => Effect.succeed(0),
    workflowStatus: () => Effect.succeed(undefined),
    issuesOf: () => Effect.succeed(new Map()),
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
