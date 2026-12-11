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
  STORED_NAMES_MIGRATION_ID,
  EVENT_NO_DELETE_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { DurableEvents } from "@vibest/schema/durable-event-manifest"
import { Event } from "@vibest/schema/event"
import { Issue } from "@vibest/schema/issue"
import { MachineEvent } from "@vibest/schema/machine-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { beforeStoredNames } from "./before-stored-names.ts"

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
  projectId: PROJECT,
  agent: "general",
  title: name,
  directory: "/p",
  harness: "pi",
  runtime: "herdr",
})

const seedBeforeOneMachine = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const bus = yield* Bus.Service

  for (const statement of [...LOG_SCHEMA, ...CORE_PROJECTION_SCHEMA, ...ISSUE_ATTENTION_SCHEMA, ...AUTOMATION_SCHEMA])
    yield* sql.unsafe(statement)
  yield* sql`DROP TRIGGER event_no_delete`
  yield* sql`INSERT INTO kv (key, value) VALUES ('event_log', 'before-one-machine')`

  for (const migration of migrations.filter(
    (m) =>
      m.id !== ONE_MACHINE_MIGRATION_ID && m.id !== STORED_NAMES_MIGRATION_ID && m.id !== EVENT_NO_DELETE_MIGRATION_ID,
  ))
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${migration.id}, 1)`

  const at = { at: 1000 }

  yield* bus.transaction(
    Effect.gen(function* () {
      yield* bus.publish(ProjectEvent.Created, { projectId: PROJECT, directory: "/p", repositories: [] }, at)
      yield* bus.publish(
        MachineEvent.Added,
        { name: "mb", target: { type: "ssh", destination: "b-host" }, machineId: MB },
        at,
      )
      yield* bus.publish(SessionEvent.Created, created(LEAD, "lead"), at)
      yield* bus.publish(SessionEvent.Created, { ...created(COPY, "away"), parentSessionId: LEAD }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: LEAD, toSessionId: COPY }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: COPY, toSessionId: LEAD }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: COPY, toSessionId: ELSEWHERE, toMachineId: MB }, at)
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
        { machineId: MB, itemId: HELD, sessionId: COPY, recipientSessionId: COPY, type: "send", text: "held" },
        at,
      )
      yield* bus.publish(
        MachineEvent.OutboxQueued,
        {
          machineId: MB,
          itemId: RELAY,
          sessionId: LEAD,
          recipientSessionId: `mc:${COPY}`,
          type: "send",
          text: "relay",
        },
        at,
      )
      yield* bus.publish(MachineEvent.OutboxQueued, { machineId: MB, itemId: KEPT, sessionId: LEAD, text: "done" }, at)
      yield* bus.publish(MachineEvent.OutboxAcked, { machineId: MB, itemIds: [HELD, KEPT] }, at)
    }),
  )

  yield* sql`ALTER TABLE remote DROP COLUMN calls_me`
  yield* sql`ALTER TABLE session ADD COLUMN machine TEXT NOT NULL DEFAULT ''`
  yield* sql`ALTER TABLE session ADD COLUMN start TEXT`
  yield* sql`UPDATE session SET machine = 'mb', start = ${JSON.stringify(START)} WHERE id = ${COPY}`
  yield* sql`DROP TRIGGER event_no_update`

  for (const row of yield* sql<{
    position: number
    type: string
    data: string
  }>`SELECT position, type, data FROM event`) {
    const definition = DurableEvents.get(row.type)!
    const first = definition.previous.find((previous) => previous.version === 1)

    if (first === undefined) continue

    const data = Schema.encodeUnknownSync(first.schema as Schema.Codec<unknown, unknown>)(
      Schema.decodeUnknownSync(definition.data)(JSON.parse(row.data)),
    )

    yield* sql`UPDATE event SET type = ${Event.versionedType(first.type ?? definition.type, 1)}, data = ${JSON.stringify(data)}
      WHERE position = ${row.position}`
  }

  yield* sql`UPDATE event SET data = json_set(data, '$.machine', '') WHERE aggregate_id = ${LEAD}
    AND type = 'session.created.1'`
  yield* sql`UPDATE event SET data = json_set(data, '$.machine', 'mb', '$.start', json(${JSON.stringify(START)}))
    WHERE aggregate_id = ${COPY} AND type = 'session.created.1'`
  yield* sql.unsafe(APPEND_ONLY_TRIGGER)
  yield* beforeStoredNames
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
          [...(yield* sql`SELECT from_session_id, to_machine_id, to_session_id FROM session_edge`)],
          [
            { fromSessionId: LEAD, toMachineId: MB, toSessionId: COPY },
            { fromSessionId: COPY, toMachineId: "", toSessionId: LEAD },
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
