import type { Environment } from "@vibest/schema/environment"
import { ID } from "@vibest/schema/id"
import { Clock, Effect } from "effect"
import { SecureRandom } from "effect/crypto"
import { SqlClient, type SqlError } from "effect/sql"

import { environmentMigration } from "./migration/20261213000000-environment.ts"
import { executionCompletedMigration } from "./migration/20261214000000-execution-completed.ts"
import { guestMigration } from "./migration/20261222000000-guest.ts"
import { sessionNeedsLookMigration } from "./migration/20261223000000-session-needs-look.ts"
import { workflowMigration } from "./migration/20261225000000-workflow.ts"
import { deviceMigration } from "./migration/20261227000000-device.ts"
import { environmentOneRowMigration } from "./migration/20261229000000-environment-one-row.ts"
import { devicePushMigration } from "./migration/20261230000000-device-push.ts"
import { automationAgentSessionMigration } from "./migration/20261231000000-automation-agent-session.ts"
import {
  AUTOMATION_SCHEMA,
  BASELINE_MIGRATIONS,
  DatabaseOpenFailed,
  inspectSchema,
  LOG_SCHEMA,
  PROJECTION_SCHEMA,
  WORKFLOW_SCHEMA,
} from "./schema.sql.ts"

export type Migration = {
  readonly id: string
  readonly up: (
    tx: SqlClient.SqlClient,
    environmentId: Environment.Id,
  ) => Effect.Effect<void, SqlError.SqlError | DatabaseOpenFailed>
}

export const migrations: ReadonlyArray<Migration> = [
  environmentMigration,
  executionCompletedMigration,
  guestMigration,
  sessionNeedsLookMigration,
  workflowMigration,
  deviceMigration,
  environmentOneRowMigration,
  devicePushMigration,
  automationAgentSessionMigration,
]

export const knownMigrations = (input: ReadonlyArray<Migration> = migrations): ReadonlySet<string> =>
  new Set([...BASELINE_MIGRATIONS, ...input.map((migration) => migration.id)])

const markApplied = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${id}, ${yield* Clock.currentTimeMillis})`
  })

export const installBaseline = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...PROJECTION_SCHEMA, ...AUTOMATION_SCHEMA, ...WORKFLOW_SCHEMA])
    yield* sql.unsafe(statement)

  const random = yield* SecureRandom.SecureRandom
  yield* sql`INSERT INTO kv (key, value) VALUES ('event_log', ${yield* random.uuidV4()})`
})

const identityMismatch = () =>
  new DatabaseOpenFailed({
    file: "vibest.db",
    message:
      "Cannot verify the environment owner. Restore the matching identity.json and database before starting vibest.",
  })

export const open = Effect.fn("Migration.open")(function* (
  environmentId: Environment.Id,
  input: ReadonlyArray<Migration> = migrations,
) {
  if (!ID.test(environmentId)) return yield* identityMismatch()
  const sql = yield* SqlClient.SqlClient
  const known = knownMigrations(input)
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* inspectSchema(known)) === "empty") {
        yield* installBaseline
        yield* sql`INSERT INTO kv (key, value) VALUES ('environment_id', ${environmentId})`

        for (const id of known) yield* markApplied(sql, id)
      } else {
        const applied = new Set((yield* sql<{ id: string }>`SELECT id FROM migration`).map((row) => row.id))
        const [owner] = yield* sql<{ value: string }>`SELECT value FROM kv WHERE key = 'environment_id'`

        if (applied.has(environmentMigration.id) ? owner?.value !== environmentId : owner !== undefined)
          return yield* identityMismatch()

        const pending = input.filter((migration) => !applied.has(migration.id))

        if (pending.length === 0) return

        for (const migration of pending) {
          yield* migration.up(sql, environmentId)
          yield* markApplied(sql, migration.id)
        }
      }

      yield* inspectSchema(known)
    }),
  )
})
