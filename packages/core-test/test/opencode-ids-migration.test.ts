import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import {
  APPEND_ONLY_TRIGGER,
  AUTOMATION_MIGRATION_ID,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  LOG_SCHEMA,
  ONE_MACHINE_MIGRATION_ID,
  VOCABULARY_MIGRATION_ID,
  ACTOR_NAMES_MIGRATION_ID,
  SESSION_CHOICE_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { MachineEvent } from "@vibest/schema/machine-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { AUTOMATION_SCHEMA_BEFORE_TARGET } from "./automation-old-schema.ts"
import { beforeStoredNames } from "./before-stored-names.ts"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "0b3f6a6e-8a52-4c1d-9b1e-2f6c1a7d9e10"
const LEAD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const WORKER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const REMOTE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const OUTBOX = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
const STUCK = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
const REMOTE_SESSION = "ffffffff-ffff-4fff-8fff-ffffffffffff"
const AUTOMATION = "aut_0000000003e81234567890abcdef"

const OLD_PROJECT_TABLE = `CREATE TABLE project (
    id        TEXT PRIMARY KEY CHECK (length(id) = 36),
    directory TEXT UNIQUE
  ) STRICT`

const NEW_ID = (prefix: string) => new RegExp(`^${prefix}_[0-9a-f]{12}[0-9A-Za-z]{14}$`)

const seedOldLog = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const bus = yield* Bus.Service

  for (const statement of [
    ...LOG_SCHEMA,
    OLD_PROJECT_TABLE,
    ...CORE_PROJECTION_SCHEMA.slice(1),
    ...AUTOMATION_SCHEMA_BEFORE_TARGET,
  ])
    yield* sql.unsafe(statement)
  yield* sql`DROP TRIGGER event_no_delete`
  yield* sql`INSERT INTO kv (key, value) VALUES ('ledger', 'before-opencode-ids')`
  yield* sql`INSERT INTO migration (id, time_completed) VALUES (${AUTOMATION_MIGRATION_ID}, 1)`
  yield* sql`INSERT INTO migration (id, time_completed) VALUES (${SESSION_CHOICE_MIGRATION_ID}, 1)`
  yield* sql`INSERT INTO migration (id, time_completed) VALUES (${ONE_MACHINE_MIGRATION_ID}, 1)`
  yield* sql`INSERT INTO migration (id, time_completed) VALUES (${VOCABULARY_MIGRATION_ID}, 1)`
  yield* sql`INSERT INTO migration (id, time_completed) VALUES (${ACTOR_NAMES_MIGRATION_ID}, 1)`

  const at = { at: 1000 }

  yield* bus.transaction(
    Effect.gen(function* () {
      yield* bus.publish(ProjectEvent.Created, { projectId: PROJECT, directory: "/p", repositories: [] }, at)
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: LEAD,
          projectId: PROJECT,
          agent: "lead",
          title: "lead",
          directory: "/p",
          harness: "claude",
          runtime: "herdr",
        },
        at,
      )
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: WORKER,
          projectId: PROJECT,
          agent: "general",
          title: "worker",
          directory: "/p",
          harness: "claude",
          runtime: "herdr",
          parentSessionId: LEAD,
        },
        at,
      )
      yield* bus.publish(SessionEvent.Linked, { sessionId: LEAD, toSessionId: WORKER }, at)
      yield* bus.publish(SessionEvent.Linked, { sessionId: LEAD, toSessionId: REMOTE_SESSION, toMachineId: REMOTE }, at)
      yield* bus.publish(
        SessionEvent.InboxEnqueued,
        {
          sessionId: WORKER,
          messageId: 1,
          sender: { type: "session", sessionId: LEAD, agent: "lead" },
          delivery: "queue",
          text: `from ${LEAD}`,
          aboutSessionId: LEAD,
        },
        at,
      )
      yield* bus.publish(MachineEvent.RemoteSeen, { machineId: REMOTE, name: "mb" }, at)
      yield* bus.publish(
        MachineEvent.OutboxQueued,
        {
          machineId: REMOTE,
          itemId: OUTBOX,
          sessionId: WORKER,
          text: "done",
          actor: { type: "session", sessionId: WORKER },
        },
        at,
      )
      yield* bus.publish(
        MachineEvent.OutboxQueued,
        {
          machineId: REMOTE,
          itemId: STUCK,
          sessionId: WORKER,
          recipientSessionId: REMOTE_SESSION,
          type: "send",
          text: "hi",
        },
        at,
      )
    }),
  )

  yield* sql`DROP TRIGGER event_no_update`
  yield* sql`UPDATE event SET id = 'evt_' || printf('%012x', created) || '0123456789ab' || printf('%04x', position)`
  yield* sql.unsafe(APPEND_ONLY_TRIGGER)
  yield* sql`INSERT INTO automation (id, project_id, session_id, name, trigger, tz, action, time_created, time_updated)
    VALUES (${AUTOMATION}, ${PROJECT}, ${LEAD}, 'nightly', '{"type":"every","every":"1 day"}', 'UTC',
      ${JSON.stringify({ type: "prompt", to: { sessionId: LEAD }, prompt: "go" })}, 1000, 1000)`
  yield* beforeStoredNames
})

describe("20261129000000_opencode_ids", () => {
  it.effect(
    "rewrites UUID sessions, old events and automations to OpenCode ids, and the read model equals a replay",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedOldLog

        yield* open()
        assert.strictEqual(yield* inspectSchema(), "ready")

        const events = yield* sql<{
          id: string
          aggregate: string
          data: string
        }>`SELECT id, aggregate_id AS aggregate, data
        FROM event ORDER BY position`

        for (const event of events) {
          assert.match(event.id, NEW_ID("evt"))
          assert.notInclude(event.data, LEAD)
          assert.notInclude(event.data, WORKER)
        }

        const named = yield* sql<{ id: string; title: string; parent: string | null }>`SELECT id, title,
        parent_session_id AS parent FROM session`

        const lead = named.find((row) => row.title === "lead")!.id
        const worker = named.find((row) => row.title === "worker")!
        assert.match(lead, NEW_ID("ses"))
        assert.match(worker.id, NEW_ID("ses"))
        assert.strictEqual(worker.parent, lead)
        assert.isTrue(worker.id < lead, "descending: the later session sorts first")

        assert.deepStrictEqual(
          (yield* sql<{
            aggregate: string
          }>`SELECT aggregate_id AS aggregate FROM event_sequence ORDER BY aggregate_id`)
            .map((row) => row.aggregate)
            .sort(),
          [(yield* sql<{ id: string }>`SELECT id FROM project`)[0]!.id, REMOTE, lead, worker.id].sort(),
        )
        assert.deepStrictEqual(yield* sql`SELECT from_session_id AS a, to_session_id AS b FROM session_edge`, [
          { a: lead, b: worker.id },
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT sender_session_id AS sender, about_session_id AS about, sender_key AS skey, text AS content FROM inbox`,
          [{ sender: lead, about: lead, skey: `/${lead}`, content: `from ${lead}` }],
        )
        assert.deepStrictEqual(
          yield* sql`SELECT id, session_id AS session, actor_session_id AS sender, acked_at IS NOT NULL AS acked
            FROM outbox ORDER BY id`,
          [
            { id: OUTBOX, session: worker.id, sender: worker.id, acked: 0 },
            { id: STUCK, session: worker.id, sender: null, acked: 1 },
          ],
        )

        const [automation] = yield* sql<{ id: string; session: string; action: string; target: string }>`SELECT id,
        actor_session_id AS session, action, target FROM automation`

        assert.match(automation!.id, NEW_ID("aut"))
        assert.strictEqual(automation!.session, lead)
        assert.deepStrictEqual(JSON.parse(automation!.action), { type: "prompt", prompt: "go" })
        assert.deepStrictEqual(JSON.parse(automation!.target), { type: "send", sessionId: lead })

        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
        yield* sql`INSERT INTO project (id, directory) VALUES (${"f".repeat(40)}, '/q')`
      }).pipe(Effect.provide(replaying())),
  )
})
