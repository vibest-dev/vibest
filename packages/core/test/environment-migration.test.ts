import { assert, describe, it } from "@effect/vitest"
import { knownMigrations, open } from "@vibest/core/database/migration"
import { historicalEdge, historicalInbox, historicalSource } from "@vibest/core/database/migration/environment-history"
import { BASELINE_MIGRATIONS } from "@vibest/core/database/schema.sql"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect, Exit, Layer, Logger, References } from "effect"
import { SqlClient } from "effect/sql"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const P = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")
const Q = Environment.Id.make("cccccccc-cccc-4ccc-accc-cccccccccccc")
const project = "prj_1111111111110000000000000P"
const parent = "ses_aaaaaaaaaaaa0000000000000A"
const child = "ses_bbbbbbbbbbbb0000000000000B"
const remote = "ses_cccccccccccc0000000000000C"
const user = "ses_dddddddddddd0000000000000D"
const missing = "ses_eeeeeeeeeeee0000000000000E"
const root = "ses_ffffffffffff0000000000000F"
const token = `${P}:${"long:".repeat(60)}`

const schema = (sql: SqlClient.SqlClient) => sql`SELECT type, name, sql FROM sqlite_schema ORDER BY type, name`

const snapshot = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name`

    return [
      yield* schema(sql),
      ...(yield* Effect.forEach(tables, ({ name }) => sql.unsafe(`SELECT rowid, * FROM ${name} ORDER BY rowid`))),
    ]
  })

const baseline = Effect.gen(function* () {
  const sql = yield* installReleased("0.0.2-beta.17", L)
  yield* sql`PRAGMA foreign_keys = ON`
  yield* sql`INSERT INTO machine VALUES ('same', 'ssh', ${P}, 7, 1)`
  yield* sql`INSERT INTO remote VALUES (${Q}, 'same', 8, 'elsewhere')`
  yield* sql`INSERT INTO project VALUES (${project}, '/repo', NULL)`
  yield* sql`INSERT INTO session (id, project_id, parent_session_id, agent, title, directory, origin_machine_id,
    origin_project_id, origin_session_id, created_at, message_id, harness, runtime) VALUES
    (${parent}, ${project}, NULL, 'main', 'A', '/', NULL, NULL, NULL, 1, NULL, 'pi', 'test'),
    (${child}, ${project}, ${parent}, 'general', 'B', '/', NULL, NULL, NULL, 2, 1, 'pi', 'test'),
    (${remote}, ${project}, NULL, 'general', 'C', '/', ${P}, 'there', ${parent}, 3, 1, 'pi', 'test'),
    (${user}, ${project}, NULL, 'general', 'D', '/', ${Q}, 'there', NULL, 4, 1, 'pi', 'test')`
  yield* sql`INSERT INTO session_edge VALUES (${parent}, '', ${child}), (${child}, '', ${parent}),
    (${child}, ${P}, ${parent}), (${parent}, '', ${remote}), (${missing}, '', ${child})`
  yield* sql`INSERT INTO event_sequence VALUES (${parent}, 3), (${child}, 2)`
  const link = JSON.stringify({ sessionId: parent, toSessionId: child })
  yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES
    ('created', ${child}, 1, 2, 'session.created.3', ${JSON.stringify({ sessionId: child, parentSessionId: parent })}),
    ('forward', ${parent}, 1, 2, 'session.linked.3', ${link}),
    ('back', ${child}, 2, 2, 'session.linked.3', ${JSON.stringify({ sessionId: child, toSessionId: parent })}),
    ('unlink', ${parent}, 2, 4, 'session.unlinked.3', ${link}),
    ('relink', ${parent}, 3, 5, 'session.linked.3', ${link})`
  yield* sql`INSERT INTO inbox (recipient_session_id,id,sender_type,sender_session_id,sender_machine,sender_key,
    request_id, transfer_id, text, status) VALUES
    (${child},1,'session',${parent},NULL,${"/" + parent},${token},NULL,'local task','pending'),
    (${remote},1,'session',${parent},'same',${"same/" + parent},${P + ":" + token},NULL,'remote task','delivered'),
    (${user},1,'user',NULL,NULL,'user',${Q + ":" + token},NULL,'project task','failed'),
    (${parent},2,'session',${child},NULL,${"/" + child},'send',NULL,'local','delivering'),
    (${parent},3,'session',${child},NULL,${"/" + child},NULL,'transfer','unlabelled transfer','pending'),
    (${parent},4,'vibest',NULL,NULL,'vibest',NULL,'notice','notice','dropped'),
    (${parent},5,'session',${child},${P},${P + "/" + child},'opaque',NULL,'label only','pending'),
    (${parent},6,'session',${missing},NULL,${"/" + missing},NULL,NULL,'absent','pending')`
  yield* sql`INSERT INTO outbox (id, seq, machine_id, session_id, recipient_session_id, type, text, actor_session_id,
      actor_machine, created_at, acked_at) VALUES
    (${P},1,${P},${remote},NULL,'send','one',${remote},NULL,1,7),
    (${L},2,'',${remote},${parent},'send','two',${remote},NULL,2,NULL),
    (${Q},3,${Q},${child},${child},'notice','three',NULL,'same',3,NULL)`
  yield* sql`INSERT INTO issue VALUES ('issue',${project},1,'task','todo',
    ${JSON.stringify([parent, "same/" + parent, P + "/" + child, missing, parent])},'[]',1,2)`
  yield* sql`INSERT INTO automation (id,project_id,actor_type,actor_session_id,name,trigger,time_zone,action,target,
    time_created,time_updated,state,event_position) VALUES ('job',${project},'session',${parent},'job','{}','UTC',
    '{"code":"same/ses_"}','{"type":"send","sessionId":"ses_aaaa"}',1,2,'{"machine":"same"}','4')`

  return sql
})

const preserved = (sql: SqlClient.SqlClient) =>
  Effect.all([
    sql`SELECT * FROM event ORDER BY position`,
    sql`SELECT * FROM event_sequence ORDER BY aggregate_id`,
    sql`SELECT * FROM sqlite_sequence`,
    sql`SELECT id, project_id, actor_type, actor_session_id, name, trigger, time_zone, action, target, status,
      next_due_at, expires_at, run_count, failures, last_run_at, last_message_id, last_outcome, last_output,
      retry_at, state, event_position, time_created, time_updated FROM automation`,
    sql`SELECT * FROM kv WHERE key <> 'environment_id'`,
    sql`SELECT * FROM migration WHERE ${sql.in("id", BASELINE_MIGRATIONS)} ORDER BY id`,
    sql`SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY name`,
  ])

describe("environment migration", () => {
  it.effect("upgrades the populated beta.17 / 0.0.3 baseline without replay and installs the same fresh schema", () =>
    Effect.gen(function* () {
      const sql = yield* baseline
      const before = yield* preserved(sql)
      yield* open(L)
      assert.deepStrictEqual(yield* preserved(sql), before)
      assert.deepStrictEqual(yield* sql`SELECT * FROM kv ORDER BY key`, [
        { key: "environment_id", value: L },
        { key: "event_log", value: "log" },
      ])
      assert.strictEqual(BASELINE_MIGRATIONS.length, 18)
      assert.deepStrictEqual(
        (yield* sql<{ id: string }>`SELECT id FROM migration ORDER BY id`).map(({ id }) => id),
        [...knownMigrations()],
      )
      assert.deepStrictEqual(yield* sql`PRAGMA foreign_key_check`, [])
      assert.deepStrictEqual(yield* sql`PRAGMA integrity_check`, [{ integrityCheck: "ok" }])

      const fresh = yield* Effect.gen(function* () {
        const db = yield* SqlClient.SqlClient
        yield* open(L)
        assert.deepStrictEqual(yield* db`SELECT value FROM kv WHERE key = 'environment_id'`, [{ value: L }])
        assert.strictEqual((yield* db`SELECT id FROM migration`).length, 27)

        return yield* schema(db)
      }).pipe(Effect.provide(Layer.fresh(memorySqlite)))

      assert.deepStrictEqual(yield* schema(sql), fresh)
      const changes = yield* sql`SELECT total_changes() AS n`
      yield* open(L)
      assert.deepStrictEqual(yield* sql`SELECT total_changes() AS n`, changes)
    }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("keeps every link between two local sessions, refusing a reused label, actor or local ID collision", () =>
    Effect.gen(function* () {
      const sql = yield* baseline
      yield* sql`INSERT INTO session (id, project_id, agent, title, directory, created_at, harness, runtime)
          VALUES (${root}, ${project}, 'main', 'F', '/', 5, 'pi', 'test')`
      yield* sql`INSERT INTO session_edge VALUES (${parent}, '', ${root})`
      yield* open(L)
      const empty = { publicKey: null, ssh: null, relay: null, admittedAt: null, callsMe: null }
      assert.deepStrictEqual(yield* sql`SELECT * FROM environment ORDER BY environment_id`, [
        { ...empty, environmentId: P, name: "same", ssh: "ssh" },
        { ...empty, environmentId: Q, name: "same", callsMe: "elsewhere" },
      ])
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM session_edge ORDER BY from_session_id, to_environment_id, to_session_id`,
        [
          { fromEnvironmentId: L, fromSessionId: parent, toEnvironmentId: L, toSessionId: child },
          { fromEnvironmentId: L, fromSessionId: parent, toEnvironmentId: L, toSessionId: root },
          { fromEnvironmentId: L, fromSessionId: child, toEnvironmentId: L, toSessionId: parent },
          { fromEnvironmentId: L, fromSessionId: child, toEnvironmentId: P, toSessionId: parent },
        ],
      )
      assert.deepStrictEqual(yield* sql`SELECT * FROM unresolved_edge ORDER BY from_session_id,to_session_id`, [
        { fromSessionId: parent, toMachineId: "", toSessionId: remote },
        { fromSessionId: missing, toMachineId: "", toSessionId: child },
      ])
      const collision = { fromSessionId: remote, toMachineId: "", toSessionId: parent }
      assert.isFalse(yield* historicalEdge(sql, L, collision))
      const edge = { fromSessionId: parent, toMachineId: "", toSessionId: child }
      assert.isTrue(yield* historicalEdge(sql, L, edge, "forward"))
      assert.isFalse(yield* historicalEdge(sql, L, edge, "relink"))
      assert.deepStrictEqual(yield* sql`SELECT sessions FROM issue`, [
        {
          sessions: JSON.stringify([
            { environmentId: L, sessionId: parent },
            { unresolved: { name: "same", sessionId: parent } },
            { unresolved: { name: P, sessionId: child } },
            { unresolved: { sessionId: missing } },
            { environmentId: L, sessionId: parent },
          ]),
        },
      ])
      assert.deepStrictEqual(
        yield* sql`SELECT environment_id, request_id, recipient_session_id, actor_environment_name, acked_at FROM outbox ORDER BY seq`,
        [
          { environmentId: P, requestId: P, recipientSessionId: null, actorEnvironmentName: null, ackedAt: 7 },
          { environmentId: "", requestId: L, recipientSessionId: parent, actorEnvironmentName: null, ackedAt: null },
          {
            environmentId: Q,
            requestId: null,
            recipientSessionId: child,
            actorEnvironmentName: "same",
            ackedAt: null,
          },
        ],
      )
    }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("reports unresolved links once after commit, never on fresh install, rollback or reopen", () =>
    Effect.gen(function* () {
      const warnings: Array<unknown> = []

      const logger = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn") warnings.push(message)
      })

      const migrate = open(L).pipe(Effect.provideService(References.CurrentLoggers, new Set([logger])))
      yield* migrate.pipe(Effect.provide(Layer.fresh(memorySqlite)))
      const sql = yield* baseline
      yield* sql`INSERT INTO session_edge VALUES ('/private', '', ${child}), (${missing}, 'secret', ${child}),
        (${missing}, '', 'message'),
        (${missing}, ${P}, ${parent}), (${missing}, ${Q}, ${parent}), (${missing}, '', ${user})`
      const rolledBack = sql.withTransaction(migrate.pipe(Effect.andThen(Effect.fail("rollback"))))
      assert.strictEqual(yield* Effect.flip(rolledBack), "rollback")
      assert.deepStrictEqual(warnings, [])

      yield* migrate
      assert.deepStrictEqual(warnings, [
        [
          "Environment migration preserved links in unresolved_edge without granting access. Verify both owners before re-linking with vibest session link <from> --to <to>.",
          {
            unresolvedCount: 8,
            sample: [
              { fromSessionId: parent, toMachineId: "", toSessionId: remote },
              { fromSessionId: missing, toMachineId: "", toSessionId: child },
              { fromSessionId: missing, toMachineId: P, toSessionId: parent },
              { fromSessionId: missing, toMachineId: Q, toSessionId: parent },
              { fromSessionId: missing, toMachineId: "", toSessionId: user },
            ],
          },
        ],
      ])
      yield* migrate
      assert.strictEqual(warnings.length, 1)
    }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("replay proves only the current creation link without a future reciprocal event", () =>
    Effect.gen(function* () {
      const sql = yield* baseline
      yield* open(L)
      yield* sql`INSERT INTO session (id, project_id, parent_session_id, agent, title, directory, created_at, harness, runtime)
        VALUES (${missing}, ${project}, ${child}, 'general', 'E', '/', 6, 'pi', 'test')`
      yield* sql`INSERT INTO event_sequence VALUES (${missing}, 1)`
      yield* sql`UPDATE event_sequence SET seq = 3 WHERE aggregate_id = ${child}`
      yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES
        ('new', ${missing}, 1, 6, 'session.created.3', ${JSON.stringify({ sessionId: missing, parentSessionId: child })}),
        ('next', ${child}, 3, 6, 'session.linked.3', ${JSON.stringify({ sessionId: child, toSessionId: missing })})`
      const edge = { fromSessionId: child, toMachineId: "", toSessionId: missing }
      assert.isTrue(yield* historicalEdge(sql, L, edge, "next"))
      assert.isFalse(yield* historicalEdge(sql, L, { ...edge, fromSessionId: missing, toSessionId: child }, "next"))
    }).pipe(Effect.provide(memorySqlite)),
  )

  for (const version of [1, 2]) {
    it.effect(`checks both links in the v${version} parent creation sequence`, () =>
      Effect.gen(function* () {
        const sql = yield* baseline
        yield* sql`INSERT INTO session (id, project_id, parent_session_id, agent, title, directory, created_at, harness, runtime)
          VALUES (${missing}, ${project}, ${child}, 'general', 'E', '/', 6, 'pi', 'test')`
        yield* sql`INSERT INTO session_edge VALUES (${child}, '', ${missing})`
        yield* sql`INSERT INTO event_sequence VALUES (${missing}, 2)`
        yield* sql`UPDATE event_sequence SET seq = 3 WHERE aggregate_id = ${child}`
        yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES
          ('older', ${missing}, 1, 6, ${`session.created.${version}`}, ${JSON.stringify({ sessionId: missing, parent: child })}),
          ('first', ${child}, 3, 6, ${`session.linked.${version}`}, ${JSON.stringify({ sessionId: child, to: missing })}),
          ('second', ${missing}, 2, 6, ${`session.linked.${version}`}, ${JSON.stringify({ sessionId: missing, to: child })})`
        yield* open(L)
        assert.strictEqual(
          (yield* sql`SELECT 1 FROM session_edge WHERE from_environment_id = ${L} AND to_environment_id = ${L}
          AND (from_session_id = ${missing} OR to_session_id = ${missing})`).length,
          2,
        )
      }).pipe(Effect.provide(memorySqlite)),
    )
  }

  it.effect(
    "keeps opaque requests, completing only the task join after creation, including a project-only origin",
    () =>
      Effect.gen(function* () {
        const sql = yield* baseline
        yield* open(L)

        const rows =
          yield* sql`SELECT source_environment_id, run_project_id, request_id, sender_environment_name FROM inbox ORDER BY rowid`

        assert.deepStrictEqual(rows, [
          { sourceEnvironmentId: L, runProjectId: project, requestId: token, senderEnvironmentName: null },
          { sourceEnvironmentId: P, runProjectId: project, requestId: token, senderEnvironmentName: "same" },
          { sourceEnvironmentId: Q, runProjectId: project, requestId: token, senderEnvironmentName: null },
          { sourceEnvironmentId: L, runProjectId: null, requestId: "send", senderEnvironmentName: null },
          { sourceEnvironmentId: null, runProjectId: null, requestId: null, senderEnvironmentName: null },
          { sourceEnvironmentId: null, runProjectId: null, requestId: null, senderEnvironmentName: null },
          { sourceEnvironmentId: null, runProjectId: null, requestId: "opaque", senderEnvironmentName: P },
          { sourceEnvironmentId: null, runProjectId: null, requestId: null, senderEnvironmentName: null },
        ])
        const sender = { type: "session", sessionId: parent }
        assert.strictEqual(yield* historicalSource(sql, L, sender), L)
        assert.isNull(yield* historicalSource(sql, L, sender, "transfer"))
        assert.isNull(yield* historicalSource(sql, L, { ...sender, machine: P }))
        assert.isNull(yield* historicalSource(sql, L, { ...sender, sessionId: missing }))
        yield* sql`UPDATE inbox SET source_environment_id = NULL, run_project_id = NULL, request_id = ${P + ":" + token}
        WHERE recipient_session_id = ${remote} AND id = 1`
        yield* historicalInbox(sql, L, remote)
        assert.deepStrictEqual(
          yield* sql`SELECT source_environment_id, run_project_id, request_id, sender_environment_name FROM inbox ORDER BY rowid`,
          rows,
        )
      }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("scopes retry keys by source, preserves acknowledged sends and keeps labels non-unique", () =>
    Effect.gen(function* () {
      const sql = yield* baseline
      yield* open(L)
      yield* sql`UPDATE environment SET ssh = 'new' WHERE environment_id = ${Q}`

      const enqueue = (id: number, source: string) => sql`INSERT INTO inbox (recipient_session_id,id,sender_type,
        sender_session_id,source_environment_id,request_id,transfer_id,text,status)
        VALUES (${parent},${id},'session',${child},${source},'send','item','test','pending')`

      yield* enqueue(11, P)
      yield* enqueue(12, Q)
      assert.isTrue(Exit.isFailure(yield* Effect.exit(enqueue(13, P))))
      assert.isTrue(Exit.isFailure(yield* Effect.exit(enqueue(13, L))))
      assert.isTrue(Exit.isFailure(yield* Effect.exit(sql`UPDATE outbox SET request_id = ${P} WHERE id = ${L}`)))
      assert.isTrue(
        Exit.isFailure(
          yield* Effect.exit(sql`UPDATE inbox SET source_environment_id = ${P} WHERE recipient_session_id = ${child}`),
        ),
      )

      for (const invalid of [P.toUpperCase(), P.replace("4bbb", "5bbb"), P.replace("9bbb", "7bbb"), "x".repeat(36)]) {
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              sql`INSERT INTO environment (environment_id, name, ssh) VALUES (${invalid}, 'bad', 'bad')`,
            ),
          ),
        )
      }
    }).pipe(Effect.provide(memorySqlite)),
  )

  for (const [phase, when] of [
    ["mid-copy", "BEFORE UPDATE ON issue"],
    ["before commit", "AFTER INSERT ON migration"],
  ]) {
    it.effect(`rolls back ${phase}, leaving the baseline, old keys and both triggers intact for retry`, () =>
      Effect.gen(function* () {
        const sql = yield* baseline
        const before = yield* snapshot(sql)
        yield* sql.unsafe(`CREATE TEMP TRIGGER fault ${when} BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
        const error = yield* open(L).pipe(Effect.flip)
        assert.strictEqual(error._tag, "SqlError")
        assert.deepStrictEqual(yield* snapshot(sql), before)
        yield* sql`DROP TRIGGER fault`
        yield* open(L)
        assert.strictEqual((yield* sql`SELECT 1 FROM migration WHERE id = '20261213000000_environment'`).length, 1)
      }).pipe(Effect.provide(memorySqlite)),
    )
  }

  it.effect("refuses bad or changed ownership, even when no migration is pending", () =>
    Effect.gen(function* () {
      const sql = yield* baseline
      yield* open(L)
      const pinned = yield* snapshot(sql)
      assert.isTrue(Exit.isFailure(yield* Effect.exit(open(P))))
      assert.deepStrictEqual(yield* snapshot(sql), pinned)
      yield* sql`UPDATE kv SET value = ${"x".repeat(36)} WHERE key = 'environment_id'`
      assert.isTrue(Exit.isFailure(yield* Effect.exit(open(L))))
      yield* sql`DELETE FROM kv WHERE key = 'environment_id'`
      assert.isTrue(Exit.isFailure(yield* Effect.exit(open(L))))
      assert.deepStrictEqual(yield* sql`SELECT * FROM kv`, [{ key: "event_log", value: "log" }])
    }).pipe(Effect.provide(memorySqlite)),
  )

  for (const change of [
    "UPDATE inbox SET sender_key = 'unexpected' WHERE id = 4",
    "ALTER TABLE machine ADD COLUMN other TEXT",
    "DROP TRIGGER event_no_update",
    "DELETE FROM migration WHERE id LIKE '%attention_ui'",
    "INSERT INTO migration VALUES ('future',1)",
    "PRAGMA application_id = 1234",
    "PRAGMA user_version = 9999",
    "UPDATE issue SET sessions = '[42]'",
    "UPDATE inbox SET request_id = 'conflict' WHERE id = 1 AND sender_type = 'session'",
  ]) {
    it.effect(`refuses a damaged, incompatible or conflicting baseline unchanged: ${change}`, () =>
      Effect.gen(function* () {
        const sql = yield* baseline
        yield* sql.unsafe(change)

        if (change.includes("'conflict'"))
          yield* sql`UPDATE session SET origin_machine_id = NULL, parent_session_id = ${parent} WHERE id = ${remote}`
        const before = yield* snapshot(sql)
        assert.isTrue(Exit.isFailure(yield* Effect.exit(open(L))))
        assert.deepStrictEqual(yield* snapshot(sql), before)
      }).pipe(Effect.provide(memorySqlite)),
    )
  }
})
