import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("migration-writes", () => {
  const migration = "packages/core/src/database/migration/20990101000000-x.ts"

  it("migration-writes: a migration writes only the log, kv, migration and automation", () => {
    const allowed = [
      "export const a = `UPDATE event SET data = 1 WHERE position = 2`",
      'export const b = "INSERT INTO event_sequence (aggregate_id, seq) VALUES (1, 1) ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1"',
      'export const c = "DELETE FROM event WHERE position = 1"',
      'export const d = "ALTER TABLE automation RENAME TO automation_previous"',
      'export const e = "DROP TABLE automation_previous"',
      'export const f = "DROP INDEX IF EXISTS event_aggregate_type_seq"',
      'export const g = "UPDATE kv SET key = 1"',
      'export const h = "INSERT INTO migration (id) VALUES (1)"',
      'export const i = "DROP TRIGGER IF EXISTS event_no_update"',
      'export const j = `UPDATE automation SET "${"x"}" = ? WHERE rowid = ?`',
      'export const k = "SELECT id FROM session WHERE ended_at IS NULL"',
    ].join("\n")

    expect(oxlintFindings(`${allowed}\n`, migration)).toEqual([])

    const refused = [
      'export const a = "UPDATE session SET title = 1"',
      'export const b = "INSERT INTO inbox (id) VALUES (1)"',
      'export const c = "DELETE FROM outbox"',
      'export const d = "ALTER TABLE session ADD COLUMN x TEXT"',
      'export const e = "CREATE TABLE issue (id TEXT)"',
      'export const f = "CREATE INDEX issue_board ON issue (id)"',
      'export const g = "DROP INDEX session_waiting"',
      'export const h = `UPDATE "${"t"}" SET a = 1`',
      'export const i = "INSERT OR IGNORE INTO session_edge (a) VALUES (1)"',
    ].join("\n")

    expect(oxlintFindings(`${refused}\n`, migration)).toEqual([
      "1 vibest(migration-writes)",
      "2 vibest(migration-writes)",
      "3 vibest(migration-writes)",
      "4 vibest(migration-writes)",
      "5 vibest(migration-writes)",
      "6 vibest(migration-writes)",
      "7 vibest(migration-writes)",
      "8 vibest(migration-writes)",
      "9 vibest(migration-writes)",
    ])
  })

  it("migration-writes: migration.ts is covered, other database files are not", () => {
    const write = 'export const a = "UPDATE session SET title = 1"\n'
    expect(oxlintFindings(write, "packages/core/src/database/migration.ts")).toEqual(["1 vibest(migration-writes)"])
    expect(oxlintFindings(write, "packages/core/src/session/projector.ts")).toEqual([])
  })
})
