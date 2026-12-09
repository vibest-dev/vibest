import { assert, describe, it } from "@effect/vitest"
import { automationFolderMigration } from "@vibest/core/database/migration/20261209000000-automation-folder"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

describe("20261209000000_automation_folder", () => {
  it.effect("drops the stored folder of existing automations once and keeps their rows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE automation (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, session_id TEXT, directory TEXT NOT NULL, name TEXT NOT NULL,
        trigger TEXT NOT NULL, tz TEXT NOT NULL, action TEXT NOT NULL, time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL
      ) STRICT`
      yield* sql`INSERT INTO automation VALUES
        ('aut_a', 'prj_a', 'ses_a', '/worktree', 'nightly', '{"type":"every","every":"1 day"}', 'UTC', '{}', 1, 1),
        ('aut_b', 'prj_a', NULL, '/project', 'hourly', '{"type":"every","every":"1 hour"}', 'UTC', '{}', 2, 2)`
      yield* automationFolderMigration.up(sql)
      yield* automationFolderMigration.up(sql)

      assert.deepStrictEqual(yield* sql`SELECT id, project_id, session_id, name FROM automation ORDER BY id`, [
        { id: "aut_a", projectId: "prj_a", sessionId: "ses_a", name: "nightly" },
        { id: "aut_b", projectId: "prj_a", sessionId: null, name: "hourly" },
      ])
      assert.isFalse(
        (yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('automation')`).some(
          (column) => column.name === "directory",
        ),
      )
    }).pipe(Effect.provide(memorySqlite)),
  )
})
