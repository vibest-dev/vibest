import { Automation } from "@vibest/schema/automation"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { AutomationChanged, Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import {
  automationSql,
  type AutomationRow,
  type Edit,
  type InsertAutomationRow,
  type ListFilter,
  type ResumePatch,
  type SettleOptions,
  type SettlePatch,
  toInfo,
} from "./sql.ts"

export * as AutomationStore from "./store.ts"

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const queries = automationSql(sql)
  const bus = yield* Bus.Service

  const changed = (row: Pick<AutomationRow, "id" | "projectId">) =>
    bus.publish(AutomationChanged, { automationId: row.id, projectId: row.projectId })

  const getRow = Effect.fn("AutomationStore.getRow")(queries.get, Effect.orDie)

  const requireRow = (id: string): Effect.Effect<AutomationRow, Automation.AutomationNotFound> =>
    getRow(id).pipe(
      Effect.flatMap((row) =>
        row !== undefined
          ? Effect.succeed(row)
          : Effect.fail(
              new Automation.AutomationNotFound({ automationId: id, message: `Automation not found: ${id}` }),
            ),
      ),
    )

  return {
    getRow,

    requireRow: Effect.fn("AutomationStore.requireRow")(requireRow),

    get: Effect.fn("AutomationStore.get")((id: string) => requireRow(id).pipe(Effect.map(toInfo))),

    list: Effect.fn("AutomationStore.list")((filter?: ListFilter) =>
      queries.list(filter).pipe(
        Effect.map((rows) => rows.map(toInfo)),
        Effect.orDie,
      ),
    ),

    create: Effect.fn("AutomationStore.create")(function* (row: InsertAutomationRow) {
      yield* queries.insert(row).pipe(Effect.orDie)
      const inserted = yield* getRow(row.id)
      yield* changed(row)

      return toInfo(inserted!)
    }),

    pause: Effect.fn("AutomationStore.pause")(function* (id: string, now: number) {
      const existing = yield* requireRow(id)

      if (existing.status !== "active") return toInfo(existing)
      yield* queries.pause(existing.id, now).pipe(Effect.orDie)
      yield* changed(existing)

      return toInfo(yield* requireRow(existing.id))
    }),

    resume: Effect.fn("AutomationStore.resume")(function* (id: string, patch: ResumePatch) {
      const existing = yield* requireRow(id)

      if (existing.status !== "paused") return toInfo(existing)
      yield* queries.resume(existing.id, patch).pipe(Effect.orDie)
      yield* changed(existing)

      return toInfo(yield* requireRow(existing.id))
    }),

    edit: Effect.fn("AutomationStore.edit")(function* (
      row: Pick<AutomationRow, "id" | "projectId">,
      patch: Edit,
      now: number,
    ) {
      yield* queries.edit(row.id, patch, now).pipe(Effect.orDie)
      yield* changed(row)
    }),

    remove: Effect.fn("AutomationStore.remove")(function* (id: string) {
      const existing = yield* requireRow(id)
      yield* queries.remove(existing.id).pipe(Effect.orDie)
      yield* changed(existing)
    }),

    settle: Effect.fn("AutomationStore.settle")(function* (
      row: Pick<AutomationRow, "id" | "projectId" | "runCount">,
      patch: SettlePatch,
      options?: SettleOptions,
    ) {
      yield* queries.settle(row, patch, options).pipe(Effect.orDie)
      yield* changed(row)
    }),

    nextDue: Effect.fn("AutomationStore.nextDue")(queries.nextDue, Effect.orDie),

    dueAt: Effect.fn("AutomationStore.dueAt")(queries.dueAt, Effect.orDie),

    activeEvents: Effect.fn("AutomationStore.activeEvents")(queries.activeEvents, Effect.orDie),

    hasUnfinishedRun: Effect.fn("AutomationStore.hasUnfinishedRun")(queries.hasUnfinishedRun, Effect.orDie),
    hasPendingInboxMessage: Effect.fn("AutomationStore.hasPendingInboxMessage")(
      queries.hasPendingInboxMessage,
      Effect.orDie,
    ),
    isSessionBusy: Effect.fn("AutomationStore.isSessionBusy")(queries.isSessionBusy, Effect.orDie),
    keptSessions: Effect.fn("AutomationStore.keptSessions")(queries.keptSessions, Effect.orDie),
    previousRunSession: Effect.fn("AutomationStore.previousRunSession")(queries.previousRunSession, Effect.orDie),
    ownRunMessageCount: Effect.fn("AutomationStore.ownRunMessageCount")(queries.ownRunMessageCount, Effect.orDie),
    isPreviousRunRetained: Effect.fn("AutomationStore.isPreviousRunRetained")(
      queries.isPreviousRunRetained,
      Effect.orDie,
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/AutomationStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node],
})
