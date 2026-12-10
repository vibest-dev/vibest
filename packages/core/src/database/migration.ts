import { randomId } from "@vibest/schema/id"
import { Clock, Effect, Layer } from "effect"
import { SqlClient, type SqlError } from "effect/sql"

import { Bus } from "../bus.ts"
import { Projectors } from "../reactor.ts"
import { automationMigration } from "./migration/20261125000000-automation.ts"
import { opencodeIdsMigration } from "./migration/20261129000000-opencode-ids.ts"
import { projectIdMigration } from "./migration/20261130000000-project-id.ts"
import { issueMigration } from "./migration/20261203000000-issue.ts"
import { sessionChoiceMigration } from "./migration/20261204000000-session-choice.ts"
import { eventLogMigration } from "./migration/20261208000000-event-log.ts"
import { automationFolderMigration } from "./migration/20261209000000-automation-folder.ts"
import { oneMachineMigration } from "./migration/20261209000001-one-machine.ts"
import { actorMigration } from "./migration/20261209000003-actor.ts"
import { automationTargetMigration } from "./migration/20261210000002-automation-target.ts"
import { eventIndexMigration } from "./migration/20261210000003-event-index.ts"
import {
  APPEND_ONLY_TRIGGERS,
  AUTOMATION_SCHEMA,
  inspectSchema,
  KNOWN_MIGRATIONS,
  LIFT_APPEND_ONLY,
  LOG_SCHEMA,
  objectCount,
  PROJECTION_SCHEMA,
  projectionCurrent,
} from "./schema.sql.ts"

export type Migration = {
  readonly id: string
  readonly up: (tx: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>
}

export const migrations: ReadonlyArray<Migration> = [
  automationMigration,
  opencodeIdsMigration,
  projectIdMigration,
  issueMigration,
  sessionChoiceMigration,
  eventLogMigration,
  automationFolderMigration,
  oneMachineMigration,
  actorMigration,
  automationTargetMigration,
  eventIndexMigration,
]

const appliedIds = (sql: SqlClient.SqlClient) =>
  sql<{ id: string }>`SELECT id FROM migration`.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))

const markApplied = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${id}, ${yield* Clock.currentTimeMillis})`
  })

export const installBaseline = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...PROJECTION_SCHEMA, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(statement)
  yield* sql`INSERT INTO kv (key, value) VALUES ('event_log', ${randomId()})`
})

const bootstrap = (sql: SqlClient.SqlClient, input: ReadonlyArray<Migration>) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* objectCount) > 0) return
      yield* installBaseline

      for (const migration of input) yield* markApplied(sql, migration.id)
    }),
  )

const pendingIn = (sql: SqlClient.SqlClient, input: ReadonlyArray<Migration>) =>
  appliedIds(sql).pipe(Effect.map((applied) => input.filter((migration) => !applied.has(migration.id))))

const rebuild = Effect.flatMap(Bus.Service, (bus) => bus.rebuild).pipe(Effect.provide(Layer.fresh(Projectors.replay)))

export const open = (input: ReadonlyArray<Migration> = migrations) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const known = new Set([...KNOWN_MIGRATIONS, ...input.map((m) => m.id)])

    if ((yield* inspectSchema(known)) === "empty") {
      yield* bootstrap(sql, input)

      return
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        const pending = yield* pendingIn(sql, input)

        if (pending.length === 0 && (yield* projectionCurrent)) return

        if (pending.length > 0) {
          for (const statement of LIFT_APPEND_ONLY) yield* sql.unsafe(statement)

          for (const migration of pending) {
            yield* migration.up(sql)
            yield* markApplied(sql, migration.id)
          }

          for (const statement of APPEND_ONLY_TRIGGERS) yield* sql.unsafe(statement)
        }

        yield* rebuild
      }),
    )
  })
