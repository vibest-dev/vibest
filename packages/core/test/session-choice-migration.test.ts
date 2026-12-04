import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { migrations, open } from "@vibest/core/database/migration"
import {
  AUTOMATION_SCHEMA,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  ISSUE_ATTENTION_SCHEMA,
  LOG_SCHEMA,
  SESSION_CHOICE_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const RAN = "ses_fffffffffff0BBBBBBBBBBBBBB"
const QUEUED = "ses_ffffffffffe0CCCCCCCCCCCCCC"

const created = (sessionId: string, name: string) => ({
  sessionId,
  project: PROJECT,
  agent: "general",
  name,
  directory: "/p",
})

const oldEvents = [
  [PROJECT, "project.created.1", { projectId: PROJECT, directory: "/p", repositories: [] }],
  [RAN, "session.created.1", created(RAN, "ran")],
  [RAN, "process.started.1", { sessionId: RAN, processId: 1, harness: "claude", runtime: "herdr" }],
  [RAN, "process.ended.1", { sessionId: RAN, processId: 1, reason: "move" }],
  [
    RAN,
    "process.started.1",
    { sessionId: RAN, processId: 2, harness: "pi", provider: "openai", model: "gpt-5", runtime: "herdr" },
  ],
  [QUEUED, "session.created.1", created(QUEUED, "queued")],
] as const

const seedBeforeChoice = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...CORE_PROJECTION_SCHEMA, ...ISSUE_ATTENTION_SCHEMA, ...AUTOMATION_SCHEMA])
    yield* sql.unsafe(statement)
  yield* sql`DROP INDEX session_waiting`

  for (const column of ["harness", "provider", "model", "runtime", "machine", "start"])
    yield* sql.unsafe(`ALTER TABLE session DROP COLUMN ${column}`)
  yield* sql`INSERT INTO kv (key, value) VALUES ('ledger', 'before-session-choice')`

  for (const migration of migrations.filter((m) => m.id !== SESSION_CHOICE_MIGRATION_ID))
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${migration.id}, 1)`

  for (const [index, [aggregate, type, data]] of oldEvents.entries()) {
    yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${aggregate}, 1)
      ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
    yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
      VALUES (${`evt_${index}`}, ${aggregate}, (SELECT seq FROM event_sequence WHERE aggregate_id = ${aggregate}), 1000,
        ${type}, ${JSON.stringify(data)})`
  }

  yield* sql`INSERT INTO project (id, directory) VALUES (${PROJECT}, '/p')`
  yield* sql`INSERT INTO session (id, project_id, agent, name, directory, created_at, process_id, active_at)
    VALUES (${RAN}, ${PROJECT}, 'general', 'ran', '/p', 1000, 2, 1000),
      (${QUEUED}, ${PROJECT}, 'general', 'queued', '/p', 1000, NULL, NULL)`
  yield* sql`INSERT INTO process (session_id, id, harness, provider, model, runtime, started_at, ended_at, end_reason)
    VALUES (${RAN}, 1, 'claude', NULL, NULL, 'herdr', 1000, 1000, 'move'),
      (${RAN}, 2, 'pi', 'openai', 'gpt-5', 'herdr', 1000, NULL, NULL)`
})

describe("20261204000000_session_choice", () => {
  it.effect(
    "fills each session's choice from its latest process, renames the end reason move to handoff, and the read model equals a replay",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeChoice
        assert.strictEqual(yield* inspectSchema(), "ready")
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(
          yield* sql`SELECT id, harness, provider, model, runtime, machine, start FROM session ORDER BY id`,
          [
            { id: QUEUED, harness: "", provider: null, model: null, runtime: "", machine: "", start: null },
            { id: RAN, harness: "pi", provider: "openai", model: "gpt-5", runtime: "herdr", machine: "", start: null },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT end_reason AS reason FROM process WHERE id = 1`, [
          { reason: "handoff" },
        ])

        const ledger = yield* sql<{ data: string }>`SELECT data FROM event ORDER BY position`
        assert.deepStrictEqual(JSON.parse(ledger[1]!.data), {
          ...created(RAN, "ran"),
          harness: "pi",
          provider: "openai",
          model: "gpt-5",
          runtime: "herdr",
          machine: "",
        })
        assert.strictEqual(JSON.parse(ledger[3]!.data).reason, "handoff")
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )
})
