import { assert, describe, it } from "@effect/vitest"
import { projectArchiveMigration } from "@vibest/core/database/migration/20261130000001-project-archive"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

describe("project archive migration", () => {
  it.effect("adds archived_at to an older project table once, and keeps its rows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE project (id TEXT PRIMARY KEY, directory TEXT UNIQUE) STRICT`
      yield* sql`INSERT INTO project (id, directory) VALUES ('prj_a', '/a')`
      yield* projectArchiveMigration.up(sql)
      yield* projectArchiveMigration.up(sql)

      assert.deepStrictEqual(yield* sql`SELECT id, directory, archived_at FROM project`, [
        { id: "prj_a", directory: "/a", archivedAt: null },
      ])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
