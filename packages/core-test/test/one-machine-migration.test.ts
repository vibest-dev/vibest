import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { migrations, open } from "@vibest/core/database/migration"
import {
  APPEND_ONLY_TRIGGER,
  AUTOMATION_SCHEMA,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  ISSUE_ATTENTION_SCHEMA,
  LOG_SCHEMA,
  ONE_MACHINE_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { Issue } from "@vibest/schema/issue"
import { MachineEvent } from "@vibest/schema/machine-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const LEAD = "ses_fffffffffff0BBBBBBBBBBBBBB"
const COPY = "ses_ffffffffffe0CCCCCCCCCCCCCC"
const ELSEWHERE = "ses_ffffffffffd0DDDDDDDDDDDDDD"
const MB = "11111111-2222-4333-8444-555555555555"
const HELD = "22222222-2222-4222-8222-222222222222"
const RELAY = "33333333-3333-4333-8333-333333333333"
const KEPT = "44444444-4444-4444-8444-444444444444"
const ISSUE = Issue.ID.make("iss_000000000001AAAAAAAAAAAAAA")
const START = { repository: "git@example.com:o/r.git", commit: "0123456" }

const created = (sessionId: string, name: string) => ({
  sessionId,
  project: PROJECT,
  agent: "general",
  name,
  directory: "/p",
  harness: "pi",
  runtime: "herdr",
})

const seedBeforeOneMachine = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const bus = yield* Bus.Service

  for (const statement of [...LOG_SCHEMA, ...CORE_PROJECTION_SCHEMA, ...ISSUE_ATTENTION_SCHEMA, ...AUTOMATION_SCHEMA])
    yield* sql.unsafe(statement)
  yield* sql`INSERT INTO kv (key, value) VALUES ('event_log', 'before-one-machine')`

  for (const migration of migrations.filter((m) => m.id !== ONE_MACHINE_MIGRATION_ID))
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${migration.id}, 1)`

  const at = { at: 1000 }

  yield* bus.transaction(
    Effect.gen(function* () {
      yield* bus.publish(ProjectEvent.Created, { projectId: PROJECT, directory: "/p", repositories: [] }, at)
      yield* bus.publish(MachineEvent.Added, { name: "mb", target: "b-host", remote: MB }, at)
      yield* bus.publish(SessionEvent.Created, created(LEAD, "lead"), at)
      yield* bus.publish(SessionEvent.Created, { ...created(COPY, "away"), parent: LEAD }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: LEAD, to: COPY }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: COPY, to: LEAD }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: COPY, to: ELSEWHERE, remote: MB }, at)
      yield* bus.publish(
        ProjectEvent.IssueCreated,
        {
          projectId: PROJECT,
          issueId: ISSUE,
          number: 1,
          title: "t",
          status: "todo",
          sessions: [LEAD, COPY],
          artifacts: [],
          actor: { type: "user" },
        },
        at,
      )
      yield* bus.publish(
        MachineEvent.OutboxQueued,
        { remoteId: MB, id: HELD, session: COPY, recipient: COPY, kind: "send", content: "held" },
        at,
      )
      yield* bus.publish(
        MachineEvent.OutboxQueued,
        { remoteId: MB, id: RELAY, session: LEAD, recipient: `mc:${COPY}`, kind: "send", content: "relay" },
        at,
      )
      yield* bus.publish(MachineEvent.OutboxQueued, { remoteId: MB, id: KEPT, session: LEAD, content: "done" }, at)
      yield* bus.publish(MachineEvent.OutboxAcked, { remoteId: MB, ids: [HELD, KEPT] }, at)
    }),
  )

  yield* sql`ALTER TABLE remote DROP COLUMN calls_me`
  yield* sql`ALTER TABLE session ADD COLUMN machine TEXT NOT NULL DEFAULT ''`
  yield* sql`ALTER TABLE session ADD COLUMN start TEXT`
  yield* sql`UPDATE session SET machine = 'mb', start = ${JSON.stringify(START)} WHERE id = ${COPY}`
  yield* sql`DROP TRIGGER event_no_update`
  yield* sql`UPDATE event SET type = substr(type, 1, length(type) - 2) || '.1' WHERE type LIKE '%.2'`
  yield* sql`UPDATE event SET data = json_set(data, '$.machine', '') WHERE aggregate_id = ${LEAD}
    AND type = 'session.created.1'`
  yield* sql`UPDATE event SET data = json_set(data, '$.machine', 'mb', '$.start', json(${JSON.stringify(START)}))
    WHERE aggregate_id = ${COPY} AND type = 'session.created.1'`
  yield* sql.unsafe(APPEND_ONLY_TRIGGER)
})

describe("20261209000001_one_machine", () => {
  it.effect(
    "drops the copies of sessions another machine runs and the sends held for it; links, issues and acks keep the machine's address; a copy's link to a session here stays, as the new code writes it; the read model equals a replay",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeOneMachine
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(yield* sql`SELECT id FROM session`, [{ id: LEAD }])
        assert.deepStrictEqual(
          yield* sql`SELECT name FROM pragma_table_info('session') WHERE name IN ('machine', 'start')`,
          [],
        )
        assert.sameDeepMembers(
          [...(yield* sql`SELECT from_session_id, to_remote_id, to_session_id FROM session_edge`)],
          [
            { fromSessionId: LEAD, toRemoteId: MB, toSessionId: COPY },
            { fromSessionId: COPY, toRemoteId: "", toSessionId: LEAD },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT sessions FROM issue`, [
          { sessions: JSON.stringify([LEAD, `mb/${COPY}`]) },
        ])
        assert.deepStrictEqual(yield* sql`SELECT id, acked_at IS NOT NULL AS acked FROM outbox`, [
          { id: KEPT, acked: 1 },
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT type, json_extract(data, '$.to') AS "to" FROM event WHERE aggregate_id = ${COPY}`,
          [{ type: "session.linked.1", to: LEAD }],
        )

        const logged = yield* sql<{ type: string; data: string }>`SELECT type, data FROM event ORDER BY position`
        assert.notInclude(logged.map((row) => row.data).join(), '"machine"')
        assert.notInclude(logged.map((row) => row.data).join(), HELD)
        assert.notInclude(logged.map((row) => row.data).join(), RELAY)
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )
})
