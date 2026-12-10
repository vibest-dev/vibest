import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { ACTOR_NAMES_MIGRATION_ID } from "../schema.sql.ts"

export const actorNamesMigration: Migration = {
  id: ACTOR_NAMES_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`ALTER TABLE session RENAME COLUMN origin_remote TO origin_remote_id`
      yield* tx`ALTER TABLE session RENAME COLUMN origin_project TO origin_project_id`
      yield* tx`ALTER TABLE session RENAME COLUMN origin_session TO origin_session_id`
      yield* tx`ALTER TABLE outbox RENAME COLUMN from_session TO actor_session_id`
      yield* tx`ALTER TABLE outbox RENAME COLUMN from_agent TO actor_agent`
      yield* tx`ALTER TABLE outbox RENAME COLUMN from_title TO actor_title`
      yield* tx`ALTER TABLE outbox RENAME COLUMN from_machine TO actor_machine`
      yield* tx`CREATE TABLE inbox_next (
        recipient_session_id   TEXT    NOT NULL,
        id                     INTEGER NOT NULL,
        sender_type            TEXT    NOT NULL CHECK (sender_type IN ('session', 'plugin', 'vibest', 'user')),
        sender_session_id      TEXT,
        sender_agent           TEXT,
        sender_title           TEXT,
        sender_machine         TEXT,
        sender_plugin          TEXT,
        sender_key             TEXT    NOT NULL,
        about_session_id       TEXT,
        content                TEXT    NOT NULL,
        request_id             TEXT,
        transfer_id            TEXT,
        status                 TEXT    NOT NULL CHECK (status IN ('pending', 'delivering', 'delivered', 'failed', 'dropped')),
        sender_execution_id    INTEGER,
        recipient_execution_id INTEGER,
        steer                  INTEGER NOT NULL DEFAULT 0 CHECK (steer IN (0, 1)),
        enqueued_at            INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (recipient_session_id, id)
      ) STRICT`
      yield* tx`INSERT INTO inbox_next SELECT recipient_session_id, id,
        CASE sender_type WHEN 'agent' THEN 'session' ELSE sender_type END, sender_session_id, sender_agent, sender_title,
        sender_machine, sender_plugin, sender_key, about_session_id, content, request_id, transfer_id, status,
        sender_execution_id, recipient_execution_id, steer, enqueued_at
        FROM inbox`
      yield* tx`DROP TABLE inbox`
      yield* tx`ALTER TABLE inbox_next RENAME TO inbox`
      yield* tx`CREATE INDEX inbox_status ON inbox (status, recipient_session_id)`
      yield* tx`CREATE INDEX inbox_sender ON inbox (sender_session_id) WHERE sender_session_id IS NOT NULL`
      yield* tx`CREATE INDEX inbox_about ON inbox (about_session_id) WHERE about_session_id IS NOT NULL`
      yield* tx`CREATE INDEX inbox_recipient_execution ON inbox (recipient_session_id, recipient_execution_id)
        WHERE recipient_execution_id IS NOT NULL`
      yield* tx`CREATE UNIQUE INDEX inbox_request ON inbox (sender_key, request_id) WHERE request_id IS NOT NULL`
      yield* tx`CREATE UNIQUE INDEX inbox_transfer ON inbox (transfer_id) WHERE transfer_id IS NOT NULL`
    }),
}
