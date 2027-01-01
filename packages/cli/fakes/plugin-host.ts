import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Generate } from "@vibest/core/provider/generate"
import { Archive } from "@vibest/core/session/archive"
import { Infos } from "@vibest/core/session/infos"
import { Sends } from "@vibest/core/session/sends"
import { Effect, Layer } from "effect"

const noSessions = Effect.die(new Error("this test has no sessions"))

export const noDecisions = Layer.succeed(Generate.Service, {
  decisions: () => Effect.die(new Error("this test asks no decision model")),
})

export const memoryPluginHost = Layer.mergeAll(
  memoryBus,
  noDecisions,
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
    keptByAutomation: () => Effect.succeed(new Set()),
  }),
  Layer.succeed(Sends.Service, {
    send: () => noSessions,
    command: () => noSessions,
    admit: () => noSessions,
    relay: () => noSessions,
    waiting: () => noSessions,
    update: () => noSessions,
    cancel: () => noSessions,
  }),
  Layer.succeed(Archive.Service, {
    archive: () => noSessions,
    stop: () => noSessions,
    finishArchive: () => noSessions,
  }),
  Layer.succeed(Dispatch.Service, { run: () => noSessions, handoff: () => noSessions, reopen: () => noSessions }),
)
