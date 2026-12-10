import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { migrations, open } from "@vibest/core/database/migration"
import {
  ACTOR_NAMES_MIGRATION_ID,
  AUTOMATION_SCHEMA,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  ISSUE_ATTENTION_SCHEMA,
  INBOX_STEER_MIGRATION_ID,
  LOG_SCHEMA,
  ONE_MACHINE_MIGRATION_ID,
  SESSION_CHOICE_MIGRATION_ID,
  STORED_NAMES_MIGRATION_ID,
  VOCABULARY_MIGRATION_ID,
  EVENT_NO_DELETE_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { beforeStoredNames, inboxBeforeStoredNames } from "./before-stored-names.ts"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const RAN = "ses_fffffffffff0BBBBBBBBBBBBBB"
const QUEUED = "ses_ffffffffffe0CCCCCCCCCCCCCC"
const AWAY = "ses_ffffffffffd0DDDDDDDDDDDDDD"
const HOSTED = "ses_ffffffffffc0EEEEEEEEEEEEEE"
const MACHINE_B = "11111111-2222-4333-8444-555555555555"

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
  [
    QUEUED,
    "session.inbox.enqueued.1",
    { sessionId: QUEUED, messageId: 1, sender: { type: "agent", session: RAN }, content: "do it" },
  ],
  [QUEUED, "session.created.1", { ...created(QUEUED, "queued"), parent: RAN, messageId: 1 }],
] as const

const seedBeforeChoice = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...CORE_PROJECTION_SCHEMA, ...ISSUE_ATTENTION_SCHEMA, ...AUTOMATION_SCHEMA])
    yield* sql.unsafe(statement)
  yield* sql`DROP INDEX session_waiting`
  yield* sql`DROP TRIGGER event_no_delete`
  yield* beforeStoredNames

  for (const column of ["harness", "provider", "model", "runtime"])
    yield* sql.unsafe(`ALTER TABLE session DROP COLUMN ${column}`)
  yield* sql`ALTER TABLE remote DROP COLUMN calls_me`
  yield* sql`ALTER TABLE session RENAME COLUMN title TO name`
  yield* sql`ALTER TABLE execution RENAME COLUMN allocated_at TO booked_at`

  for (const [table, from, to] of [
    ["session", "origin_remote_id", "origin_remote"],
    ["session", "origin_project_id", "origin_project"],
    ["session", "origin_session_id", "origin_session"],
    ["outbox", "actor_session_id", "from_session"],
    ["outbox", "actor_agent", "from_agent"],
    ["outbox", "actor_title", "from_title"],
    ["outbox", "actor_machine", "from_machine"],
  ])
    yield* sql.unsafe(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`)
  yield* sql`DROP TABLE inbox`

  for (const statement of CORE_PROJECTION_SCHEMA.filter((s) => /^CREATE TABLE inbox |ON inbox \(/.test(s)))
    yield* sql.unsafe(inboxBeforeStoredNames(statement.replace("('session', 'plugin'", "('agent', 'plugin'")))
  yield* sql`ALTER TABLE inbox DROP COLUMN enqueued_at`
  yield* sql`INSERT INTO kv (key, value) VALUES ('ledger', 'before-session-choice')`

  for (const migration of migrations.filter(
    (m) =>
      m.id !== SESSION_CHOICE_MIGRATION_ID &&
      m.id !== ONE_MACHINE_MIGRATION_ID &&
      m.id !== VOCABULARY_MIGRATION_ID &&
      m.id !== ACTOR_NAMES_MIGRATION_ID &&
      m.id !== STORED_NAMES_MIGRATION_ID &&
      m.id !== EVENT_NO_DELETE_MIGRATION_ID,
  ))
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${migration.id}, 1)`

  for (const [index, [aggregate, type, data]] of oldEvents.entries()) {
    yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${aggregate}, 1)
      ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
    yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
      VALUES (${`evt_${String(index).padStart(12, "0")}EEEEEEEEEEEEEE`}, ${aggregate}, (SELECT seq FROM event_sequence WHERE aggregate_id = ${aggregate}), 1000,
        ${type}, ${JSON.stringify(data)})`
  }

  yield* sql`INSERT INTO project (id, directory) VALUES (${PROJECT}, '/p')`
  yield* sql`INSERT INTO session (id, project_id, agent, name, directory, created_at, process_id, active_at)
    VALUES (${RAN}, ${PROJECT}, 'general', 'ran', '/p', 1000, 2, 1000)`
  yield* sql`INSERT INTO session (id, project_id, parent_session_id, agent, name, directory, created_at, active_at,
      message_id)
    VALUES (${QUEUED}, ${PROJECT}, ${RAN}, 'general', 'queued', '/p', 1000, NULL, 1)`
  yield* sql`INSERT INTO inbox (recipient_session_id, id, sender_type, sender_session_id, sender_key, content, status)
    VALUES (${QUEUED}, 1, 'agent', ${RAN}, ${`/${RAN}`}, 'do it', 'pending')`
  yield* sql`INSERT INTO process (session_id, id, harness, provider, model, runtime, started_at, ended_at, end_reason)
    VALUES (${RAN}, 1, 'claude', NULL, NULL, 'herdr', 1000, 1000, 'move'),
      (${RAN}, 2, 'pi', 'openai', 'gpt-5', 'herdr', 1000, NULL, NULL)`
})

describe("20261204000000_session_choice", () => {
  it.effect(
    "fills each session's choice from its latest process, renames the end reason move to handoff, records a session still waiting to start as not started with a notice to its creator, and the read model equals a replay",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeChoice
        assert.strictEqual(yield* inspectSchema(), "ready")
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(yield* sql`SELECT id, harness, provider, model, runtime FROM session ORDER BY id`, [
          { id: QUEUED, harness: "", provider: null, model: null, runtime: "" },
          { id: RAN, harness: "pi", provider: "openai", model: "gpt-5", runtime: "herdr" },
        ])
        assert.deepStrictEqual(yield* sql`SELECT end_reason AS reason FROM process WHERE id = 1`, [
          { reason: "handoff" },
        ])

        const logged = yield* sql<{ data: string }>`SELECT data FROM event ORDER BY position`
        assert.deepStrictEqual(JSON.parse(logged[1]!.data), {
          ...created(RAN, "ran"),
          harness: "pi",
          provider: "openai",
          model: "gpt-5",
          runtime: "herdr",
        })
        assert.strictEqual(JSON.parse(logged[3]!.data).reason, "handoff")
        assert.deepStrictEqual(yield* sql`SELECT session_id, outcome FROM execution`, [
          { sessionId: QUEUED, outcome: "not_started" },
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT recipient_session_id AS recipient, status FROM inbox ORDER BY recipient`,
          [
            { recipient: QUEUED, status: "dropped" },
            { recipient: RAN, status: "pending" },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT enqueued_at FROM inbox WHERE recipient_session_id = ${QUEUED}`, [
          { enqueuedAt: 1000 },
        ])
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )

  it.effect("a queued session whose first input already ended is not recorded again and its creator is not told", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seedBeforeChoice
      yield* sql`UPDATE inbox SET status = 'dropped' WHERE recipient_session_id = ${QUEUED}`
      yield* sql`INSERT INTO execution (session_id, id, process_id, typed, booked_at, owner, outcome)
        VALUES (${QUEUED}, 1, NULL, NULL, 1000, 0, 'not_started')`
      yield* open()

      assert.deepStrictEqual(yield* sql`SELECT session_id, id, outcome FROM execution`, [
        { sessionId: QUEUED, id: 1, outcome: "not_started" },
      ])
      assert.deepStrictEqual(yield* sql`SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ${RAN}`, [
        { n: 0 },
      ])
    }).pipe(Effect.provide(replaying())),
  )

  it.effect(
    "a session another machine runs for one of these gets a row here, which the one machine migration then drops; the link keeps that machine",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeChoice
        yield* sql`INSERT INTO machine (name, target, remote_id, connected_at, created_at)
          VALUES ('mb', 'b-host', ${MACHINE_B}, 1000, 1000)`
        yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES ('mb', 1)`
        yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
          VALUES ('evt_000000000000MachineAddedAA', 'mb', 1, 1000, 'machine.added.1',
            ${JSON.stringify({ name: "mb", target: "b-host", remote: MACHINE_B })})`
        yield* sql`INSERT INTO session_edge (from_session_id, to_remote_id, to_session_id)
          VALUES (${RAN}, ${MACHINE_B}, ${AWAY})`
        yield* sql`UPDATE event_sequence SET seq = seq + 1 WHERE aggregate_id = ${RAN}`
        yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
          VALUES ('evt_000000000000SessionLinkedA', ${RAN}, (SELECT seq FROM event_sequence WHERE aggregate_id = ${RAN}), 1000,
            'session.linked.1', ${JSON.stringify({ sessionId: RAN, to: AWAY, remote: MACHINE_B })})`
        yield* open()

        assert.deepStrictEqual(yield* sql`SELECT id FROM session WHERE id = ${AWAY}`, [])
        assert.deepStrictEqual(yield* sql`SELECT from_session_id, to_machine_id, to_session_id FROM session_edge`, [
          { fromSessionId: RAN, toMachineId: MACHINE_B, toSessionId: AWAY },
        ])
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )

  it.effect(
    "a reply link from a session hosted here to the session on another machine that started it gets no row",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const origin = { remote: MACHINE_B, project: "prj_000000000002AAAAAAAAAAAAAA", session: AWAY }
        yield* seedBeforeChoice
        yield* sql`INSERT INTO machine (name, target, remote_id, connected_at, created_at)
        VALUES ('mb', 'b-host', ${MACHINE_B}, 1000, 1000)`
        yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES ('mb', 1)`
        yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES ('evt_000000000000MachineAddedAA', 'mb', 1, 1000, 'machine.added.1',
          ${JSON.stringify({ name: "mb", target: "b-host", remote: MACHINE_B })})`
        yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${HOSTED}, 2)`
        yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES ('evt_000000000000HostedCreatedA', ${HOSTED}, 1, 1000, 'session.created.1',
          ${JSON.stringify({ ...created(HOSTED, "hosted"), origin })}),
          ('evt_000000000000ReplyLinkedAAA', ${HOSTED}, 2, 1000, 'session.linked.1',
          ${JSON.stringify({ sessionId: HOSTED, to: AWAY, remote: MACHINE_B })})`
        yield* sql`INSERT INTO session (id, project_id, agent, name, directory, origin_remote, origin_project, origin_session,
          created_at, active_at)
        VALUES (${HOSTED}, ${PROJECT}, 'general', 'hosted', '/p', ${origin.remote}, ${origin.project}, ${origin.session},
          1000, 1000)`
        yield* sql`INSERT INTO session_edge (from_session_id, to_remote_id, to_session_id)
        VALUES (${HOSTED}, ${MACHINE_B}, ${AWAY})`
        yield* open()

        assert.deepStrictEqual(yield* sql`SELECT id FROM session WHERE id = ${AWAY}`, [])
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )

  for (const [catalog, fromMain] of [
    ["from main, with neither", true],
    ["with only the session choice", false],
  ] as const)
    it.effect(`a catalog ${catalog} applies the inbox steer and session choice migrations in that order`, () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeChoice
        yield* sql`ALTER TABLE inbox DROP COLUMN steer`
        yield* sql`DELETE FROM migration WHERE id = ${INBOX_STEER_MIGRATION_ID}`

        if (!fromMain) {
          yield* open(
            migrations.filter(
              (m) =>
                m.id !== INBOX_STEER_MIGRATION_ID &&
                m.id !== ACTOR_NAMES_MIGRATION_ID &&
                m.id !== STORED_NAMES_MIGRATION_ID,
            ),
          )
          assert.deepStrictEqual(yield* sql`SELECT name FROM pragma_table_info('inbox') WHERE name = 'steer'`, [])
        }

        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(
          yield* sql`SELECT name FROM pragma_table_info('inbox') WHERE name IN ('delivery', 'enqueued_at') ORDER BY name`,
          [{ name: "delivery" }, { name: "enqueued_at" }],
        )
        assert.deepStrictEqual(
          (yield* sql<{ id: string }>`SELECT id FROM migration ORDER BY rowid`).map((row) => row.id).slice(-7),
          fromMain
            ? [
                INBOX_STEER_MIGRATION_ID,
                SESSION_CHOICE_MIGRATION_ID,
                ONE_MACHINE_MIGRATION_ID,
                VOCABULARY_MIGRATION_ID,
                ACTOR_NAMES_MIGRATION_ID,
                STORED_NAMES_MIGRATION_ID,
                EVENT_NO_DELETE_MIGRATION_ID,
              ]
            : [
                SESSION_CHOICE_MIGRATION_ID,
                ONE_MACHINE_MIGRATION_ID,
                VOCABULARY_MIGRATION_ID,
                EVENT_NO_DELETE_MIGRATION_ID,
                INBOX_STEER_MIGRATION_ID,
                ACTOR_NAMES_MIGRATION_ID,
                STORED_NAMES_MIGRATION_ID,
              ],
        )

        if (fromMain) assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
    )
})
