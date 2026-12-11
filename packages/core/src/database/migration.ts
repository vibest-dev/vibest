import { randomId } from "@vibest/schema/id"
import { Clock, Effect } from "effect"
import { SqlClient, type SqlError } from "effect/sql"

import { automationMigration } from "./migration/20261125000000-automation.ts"
import { opencodeIdsMigration } from "./migration/20261129000000-opencode-ids.ts"
import { taskAttentionMigration } from "./migration/20261129000001-task-attention.ts"
import { projectIdMigration } from "./migration/20261130000000-project-id.ts"
import { projectArchiveMigration } from "./migration/20261130000001-project-archive.ts"
import { issueMigration } from "./migration/20261203000000-issue.ts"
import { inboxSteerMigration } from "./migration/20261204000000-inbox-steer.ts"
import { sessionChoiceMigration } from "./migration/20261204000000-session-choice.ts"
import { eventLogMigration } from "./migration/20261208000000-event-log.ts"
import { automationFolderMigration } from "./migration/20261209000000-automation-folder.ts"
import { oneMachineMigration } from "./migration/20261209000001-one-machine.ts"
import { vocabularyMigration } from "./migration/20261209000002-vocabulary.ts"
import { actorMigration } from "./migration/20261209000003-actor.ts"
import { actorNamesMigration } from "./migration/20261210000000-actor-names.ts"
import { storedNamesMigration } from "./migration/20261210000001-stored-names.ts"
import { automationTargetMigration } from "./migration/20261210000002-automation-target.ts"
import { eventNoDeleteMigration } from "./migration/20261210000003-event-no-delete.ts"
import { attentionUiMigration } from "./migration/20261210000004-attention-ui.ts"
import {
  APPEND_ONLY_TRIGGER,
  AUTOMATION_SCHEMA,
  inspectSchema,
  KNOWN_MIGRATIONS,
  LOG_SCHEMA,
  objectCount,
  PROJECTION_SCHEMA,
} from "./schema.sql.ts"

export type Migration = {
  readonly id: string
  readonly up: (tx: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>
}

export const migrations: ReadonlyArray<Migration> = [
  automationMigration,
  opencodeIdsMigration,
  taskAttentionMigration,
  projectIdMigration,
  projectArchiveMigration,
  issueMigration,
  inboxSteerMigration,
  sessionChoiceMigration,
  eventLogMigration,
  automationFolderMigration,
  oneMachineMigration,
  vocabularyMigration,
  actorMigration,
  actorNamesMigration,
  storedNamesMigration,
  automationTargetMigration,
  eventNoDeleteMigration,
  attentionUiMigration,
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

        if (pending.length === 0) return
        yield* sql`DROP TRIGGER event_no_update`

        for (const migration of pending) {
          yield* migration.up(sql)
          yield* markApplied(sql, migration.id)
        }

        yield* sql.unsafe(APPEND_ONLY_TRIGGER)
      }),
    )
  })
