import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const WORKFLOW_RUN = `CREATE TABLE workflow_run (
    id                 TEXT PRIMARY KEY,
    creator_session_id TEXT NOT NULL,
    code               TEXT NOT NULL,
    status             TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
    output             TEXT,
    error              TEXT,
    time_created       INTEGER NOT NULL,
    time_updated       INTEGER NOT NULL
  ) STRICT`

const WORKFLOW_STEP = `CREATE TABLE workflow_step (
    id              TEXT PRIMARY KEY,
    workflow_run_id TEXT NOT NULL,
    key             TEXT NOT NULL,
    session_id      TEXT,
    output_schema   TEXT,
    status          TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
    output          TEXT,
    error           TEXT,
    time_created    INTEGER NOT NULL,
    time_updated    INTEGER NOT NULL
  ) STRICT`

export const workflowMigration: Migration = {
  id: "20261225000000_workflow",
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe(WORKFLOW_RUN)
      yield* sql.unsafe(WORKFLOW_STEP)
      yield* sql.unsafe("CREATE UNIQUE INDEX workflow_step_key ON workflow_step (workflow_run_id, key)")
      yield* sql.unsafe("CREATE INDEX workflow_step_session ON workflow_step (session_id)")
    }),
}
