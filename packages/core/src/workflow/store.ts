import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer } from "effect"

import { Database } from "../database/database.ts"
import {
  type End,
  endRun,
  endStep,
  insertRun,
  insertStep,
  newestStep,
  type NewStep,
  openStep,
  runAbove,
  runningStep,
  type RunRow,
  stepOf,
  stepsOf,
} from "./sql.ts"

export * as WorkflowStore from "./store.ts"

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const now = Clock.currentTimeMillis
  const waiting = new Map<string, Deferred.Deferred<void>>()

  const end = Effect.fn("WorkflowStore.endStep")(function* (id: string, how: End & { readonly unstarted?: true }) {
    yield* endStep(sql, id, how, yield* now).pipe(Effect.orDie)
    const waiter = waiting.get(id)

    if (waiter !== undefined) yield* Deferred.succeed(waiter, undefined)
  })

  return {
    openStep: Effect.fn("WorkflowStore.openStep")((sessionId: string) => openStep(sql, sessionId).pipe(Effect.orDie)),

    runningStep: Effect.fn("WorkflowStore.runningStep")((sessionId: string) =>
      runningStep(sql, sessionId).pipe(Effect.orDie),
    ),

    newestStep: Effect.fn("WorkflowStore.newestStep")((sessionId: string) =>
      newestStep(sql, sessionId).pipe(Effect.orDie),
    ),

    newestStatus: Effect.fn("WorkflowStore.newestStatus")((sessionId: string) =>
      newestStep(sql, sessionId).pipe(
        Effect.map((step) => step?.status),
        Effect.orDie,
      ),
    ),

    step: Effect.fn("WorkflowStore.step")((run: string, key: string) => stepOf(sql, run, key).pipe(Effect.orDie)),

    steps: Effect.fn("WorkflowStore.steps")((run: string) => stepsOf(sql, run).pipe(Effect.orDie)),

    listedSteps: Effect.fn("WorkflowStore.listedSteps")((run: string) =>
      stepsOf(sql, run, sql`NULL AS output`).pipe(Effect.orDie),
    ),

    insertStep: Effect.fn("WorkflowStore.insertStep")(function* (row: NewStep) {
      yield* insertStep(sql, row, yield* now).pipe(Effect.orDie)
    }),

    endStep: end,

    stepEnd: (id: string) =>
      Effect.acquireUseRelease(
        Effect.tap(Deferred.make<void>(), (waiter) => Effect.sync(() => waiting.set(id, waiter))),
        (waiter) =>
          Effect.gen(function* () {
            const [step] = yield* sql`SELECT 1 FROM workflow_step WHERE id = ${id} AND status = 'running'`

            if (step !== undefined) yield* Deferred.await(waiter)
          }).pipe(Effect.orDie),
        () => Effect.sync(() => waiting.delete(id)),
      ),

    insertRun: Effect.fn("WorkflowStore.insertRun")(function* (row: Pick<RunRow, "id" | "creatorSessionId" | "code">) {
      yield* insertRun(sql, row, yield* now).pipe(Effect.orDie)
    }),

    endRun: Effect.fn("WorkflowStore.endRun")(function* (id: string, how: End) {
      yield* endRun(sql, id, how, yield* now).pipe(Effect.orDie)
    }),

    run: Effect.fn("WorkflowStore.run")((id: string) =>
      sql<RunRow>`SELECT * FROM workflow_run WHERE id = ${id}`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    runsOf: Effect.fn("WorkflowStore.runsOf")((creator: string, before: string | undefined, limit: number) =>
      sql<RunRow>`SELECT id, creator_session_id, code, status, NULL AS output, error, time_created, time_updated
        FROM workflow_run WHERE creator_session_id = ${creator}
        ${before === undefined ? sql`` : sql`AND id < ${before}`} ORDER BY id DESC LIMIT ${limit}`.pipe(Effect.orDie),
    ),

    runningRuns: sql<RunRow>`SELECT * FROM workflow_run WHERE status = 'running' ORDER BY id`.pipe(Effect.orDie),

    runAbove: Effect.fn("WorkflowStore.runAbove")((sessionId: string) => runAbove(sql, sessionId).pipe(Effect.orDie)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/WorkflowStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Database.node] })
