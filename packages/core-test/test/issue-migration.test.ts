import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { migrations, open } from "@vibest/core/database/migration"
import {
  AUTOMATION_SCHEMA,
  inspectSchema,
  ISSUE_MIGRATION_ID,
  LOG_SCHEMA,
  PROJECTION_SCHEMA,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const SESSION = "ses_fffffffffff0BBBBBBBBBBBBBB"
const OLD = "tsk_000000000002CCCCCCCCCCCCCC"
const NEW = "iss_000000000002CCCCCCCCCCCCCC"
const ATTENTION = "att_000000000003DDDDDDDDDDDDDD"
const ARTIFACT = `artifacts/${OLD}.md`
const actor = { type: "user" }

const oldEvents = [
  ["project.created.1", { projectId: PROJECT, directory: "/p", repositories: [] }],
  [
    "project.task.created.1",
    {
      projectId: PROJECT,
      taskId: OLD,
      number: 1,
      title: "ship",
      status: "todo",
      sessions: [],
      artifacts: [ARTIFACT],
      actor,
    },
  ],
  [
    "project.attention.opened.1",
    { projectId: PROJECT, attentionId: ATTENTION, sessionId: SESSION, taskId: OLD, summary: `see ${OLD}`, actor },
  ],
  ["project.task.updated.1", { projectId: PROJECT, taskId: OLD, status: "done", actor }],
  ["project.attention.resolved.1", { projectId: PROJECT, attentionId: ATTENTION, reason: "task_closed", actor }],
] as const

const seedTaskBoard = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...PROJECTION_SCHEMA, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(statement)
  yield* sql`DROP TABLE issue`
  yield* sql`DROP TABLE attention`
  yield* sql`CREATE TABLE task (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, artifacts TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT`
  yield* sql`CREATE TABLE attention (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, session_id TEXT, task_id TEXT, summary TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_at INTEGER) STRICT`
  yield* sql`INSERT INTO kv (key, value) VALUES ('ledger', 'before-issue')`

  for (const migration of migrations.filter((m) => m.id !== ISSUE_MIGRATION_ID))
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${migration.id}, 1)`
  yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${PROJECT}, ${oldEvents.length})`

  for (const [index, [type, data]] of oldEvents.entries())
    yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
      VALUES (${`evt_${String(index).padStart(12, "0")}EEEEEEEEEEEEEE`}, ${PROJECT}, ${index + 1}, 1000, ${type}, ${JSON.stringify(data)})`
  yield* sql`INSERT INTO project (id, directory) VALUES (${PROJECT}, '/p')`
  yield* sql`INSERT INTO task (id, project_id, number, title, status, artifacts, created_at, updated_at)
    VALUES (${OLD}, ${PROJECT}, 1, 'ship', 'done', ${JSON.stringify([ARTIFACT])}, 1000, 1000)`
  yield* sql`INSERT INTO attention (id, project_id, session_id, task_id, summary, created_at, updated_at, resolved_at)
    VALUES (${ATTENTION}, ${PROJECT}, ${SESSION}, ${OLD}, ${`see ${OLD}`}, 1000, 1000, 1000)`
})

describe("20261203000000_issue", () => {
  it.effect(
    "renames the task board to issue: tables, columns, indexes, board ids and logged facts; text that mentions an old id stays",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedTaskBoard
        assert.strictEqual(yield* inspectSchema(), "ready")
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(yield* sql`SELECT id, status, artifacts FROM issue`, [
          { id: NEW, status: "done", artifacts: JSON.stringify([ARTIFACT]) },
        ])
        assert.deepStrictEqual(yield* sql`SELECT issue_id AS issue, summary FROM attention`, [
          { issue: NEW, summary: `see ${OLD}` },
        ])
        assert.deepStrictEqual(
          (yield* sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE name LIKE '%task%'`).map(
            (row) => row.name,
          ),
          [],
        )

        const logged = yield* sql<{ type: string; data: string }>`SELECT type, data FROM event ORDER BY position`
        assert.deepStrictEqual(
          logged.map((row) => row.type),
          [
            "project.created.1",
            "project.issue.created.1",
            "project.attention.opened.1",
            "project.issue.updated.1",
            "project.attention.resolved.1",
          ],
        )
        const data = logged.map((row) => row.data).join("\n")
        assert.notInclude(data, "taskId")
        assert.notInclude(data, `"${OLD}"`)
        assert.include(data, ARTIFACT)
        assert.include(logged[4]!.data, '"reason":"issue_closed"')
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )
})
