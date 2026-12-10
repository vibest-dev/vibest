import { assert, describe, it } from "@effect/vitest"
import { vocabularyMigration } from "@vibest/core/database/migration/20261209000002-vocabulary"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

describe("20261209000002_vocabulary", () => {
  it.effect("renames the session title and execution start, and a completed execution becomes succeeded", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE session (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT`
      yield* sql`CREATE TABLE execution (
        session_id   TEXT NOT NULL,
        id           INTEGER NOT NULL,
        process_id   INTEGER,
        typed        TEXT,
        booked_at    INTEGER NOT NULL,
        started_at   INTEGER,
        outcome      TEXT CHECK (outcome IN ('completed', 'failed', 'interrupted', 'lost', 'not_started')),
        failure      TEXT,
        failure_kind TEXT CHECK (failure_kind IN ('limit')),
        reply        TEXT,
        ended_at     INTEGER,
        owner        INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, id)
      ) STRICT`
      yield* sql`INSERT INTO session VALUES ('ses_a', 'Build')`
      yield* sql`INSERT INTO execution (session_id, id, booked_at, outcome, reply, owner) VALUES
        ('ses_a', 1, 10, 'completed', 'done', 0), ('ses_a', 2, 20, 'failed', NULL, 0), ('ses_a', 3, 30, NULL, NULL, 1)`
      yield* vocabularyMigration.up(sql)

      assert.deepStrictEqual(yield* sql`SELECT id, title FROM session`, [{ id: "ses_a", title: "Build" }])
      assert.deepStrictEqual(yield* sql`SELECT id, allocated_at, outcome, reply, owner FROM execution ORDER BY id`, [
        { id: 1, allocatedAt: 10, outcome: "succeeded", reply: "done", owner: 0 },
        { id: 2, allocatedAt: 20, outcome: "failed", reply: null, owner: 0 },
        { id: 3, allocatedAt: 30, outcome: null, reply: null, owner: 1 },
      ])
      assert.lengthOf(yield* sql`SELECT name FROM sqlite_master WHERE name = 'execution_open'`, 1)
    }).pipe(Effect.provide(memorySqlite)),
  )
})
