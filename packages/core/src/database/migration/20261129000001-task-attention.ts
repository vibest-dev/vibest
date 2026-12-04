import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { TASK_ATTENTION_MIGRATION_ID } from "../schema.sql.ts"

const SCHEMA = [
  `CREATE TABLE task (
    id         TEXT    PRIMARY KEY,
    project_id TEXT    NOT NULL,
    number     INTEGER NOT NULL,
    title      TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN (
                 'backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'
               )),
    sessions   TEXT    NOT NULL DEFAULT '[]',
    artifacts  TEXT    NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (project_id, number)
  ) STRICT`,
  `CREATE INDEX task_board ON task (project_id, status, number)`,
  `CREATE TABLE attention (
    id          TEXT    PRIMARY KEY,
    project_id  TEXT    NOT NULL,
    session_id  TEXT,
    task_id     TEXT,
    summary     TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    resolved_at INTEGER
  ) STRICT`,
  `CREATE INDEX attention_open ON attention (project_id, updated_at DESC, id DESC) WHERE resolved_at IS NULL`,
  `CREATE INDEX attention_session_open ON attention (session_id) WHERE resolved_at IS NULL AND session_id IS NOT NULL`,
  `CREATE INDEX attention_task_open ON attention (task_id) WHERE resolved_at IS NULL AND task_id IS NOT NULL`,
]

export const taskAttentionMigration: Migration = {
  id: TASK_ATTENTION_MIGRATION_ID,
  up: (tx) => Effect.forEach(SCHEMA, (statement) => tx.unsafe(statement), { discard: true }),
}
