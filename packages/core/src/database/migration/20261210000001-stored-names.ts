import { Routing, StoredRouting } from "@vibest/schema/plugin"
import { Effect, Schema } from "effect"

import type { Migration } from "../migration.ts"
import { OUTBOX_MACHINE_INDEX, STORED_NAMES_MIGRATION_ID } from "../schema.sql.ts"

const routing = (stored: string) =>
  JSON.stringify(Schema.encodeSync(Routing)(Schema.decodeUnknownSync(StoredRouting)(JSON.parse(stored))))

export const storedNamesMigration: Migration = {
  id: STORED_NAMES_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`ALTER TABLE session RENAME COLUMN origin_remote_id TO origin_machine_id`
      yield* tx`ALTER TABLE session_edge RENAME COLUMN to_remote_id TO to_machine_id`
      yield* tx`ALTER TABLE machine RENAME COLUMN remote_id TO machine_id`
      yield* tx`ALTER TABLE outbox RENAME COLUMN remote_id TO machine_id`
      yield* tx`ALTER TABLE outbox RENAME COLUMN kind TO type`
      yield* tx`DROP INDEX outbox_remote`
      yield* tx.unsafe(OUTBOX_MACHINE_INDEX)
      yield* tx`ALTER TABLE project_repository RENAME COLUMN remote_url TO url`
      yield* tx`ALTER TABLE outbox RENAME COLUMN content TO text`
      yield* tx`ALTER TABLE outbox RENAME COLUMN recipient TO recipient_session_id`
      yield* tx`ALTER TABLE inbox RENAME COLUMN content TO text`
      yield* tx`ALTER TABLE inbox ADD COLUMN delivery TEXT NOT NULL DEFAULT 'queue' CHECK (delivery IN ('steer', 'queue'))`
      yield* tx`UPDATE inbox SET delivery = 'steer' WHERE steer = 1`
      yield* tx`ALTER TABLE inbox DROP COLUMN steer`

      for (const row of yield* tx<{ sessionId: string; id: number; routing: string }>`SELECT session_id, id, routing
        FROM process WHERE routing IS NOT NULL`)
        yield* tx`UPDATE process SET routing = ${routing(row.routing)} WHERE session_id = ${row.sessionId} AND id = ${row.id}`
    }),
}
