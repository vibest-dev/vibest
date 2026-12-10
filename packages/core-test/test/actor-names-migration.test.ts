import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import {
  ACTOR_NAMES_MIGRATION_ID,
  CORE_PROJECTION_SCHEMA,
  inspectSchema,
  STORED_NAMES_MIGRATION_ID,
} from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { beforeStoredNames, inboxBeforeStoredNames } from "./before-stored-names.ts"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const OTHER = "prj_000000000002AAAAAAAAAAAAAA"
const LEAD = "ses_fffffffffff0BBBBBBBBBBBBBB"
const HOSTED = "ses_ffffffffffe0CCCCCCCCCCCCCC"
const AWAY = "ses_ffffffffffd0DDDDDDDDDDDDDD"
const REMOTE = "11111111-2222-4333-8444-555555555555"
const OUTBOX = "aaaaaaaa-2222-4333-8444-555555555555"

const created = (sessionId: string, name: string) => ({
  sessionId,
  project: PROJECT,
  agent: "general",
  name,
  directory: "/p",
  harness: "pi",
  runtime: "herdr",
})

const oldEvents = [
  [PROJECT, "project.created.1", { projectId: PROJECT, directory: "/p", repositories: [] }],
  [REMOTE, "remote.seen.1", { remoteId: REMOTE, name: "mb" }],
  [LEAD, "session.created.1", created(LEAD, "lead")],
  [
    HOSTED,
    "session.created.1",
    { ...created(HOSTED, "hosted"), origin: { remote: REMOTE, project: OTHER, session: AWAY } },
  ],
  [
    HOSTED,
    "session.inbox.enqueued.1",
    { sessionId: HOSTED, messageId: 1, sender: { type: "agent", session: LEAD, title: "lead" }, content: "hi" },
  ],
  [
    REMOTE,
    "remote.outbox.queued.1",
    {
      remoteId: REMOTE,
      id: OUTBOX,
      session: HOSTED,
      recipient: AWAY,
      kind: "send",
      content: "done",
      from: { session: HOSTED, agent: "general", title: "hosted" },
    },
  ],
] as const

const seedBeforeActorNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* open()
  yield* sql`DELETE FROM migration WHERE id IN (${ACTOR_NAMES_MIGRATION_ID}, ${STORED_NAMES_MIGRATION_ID})`
  yield* beforeStoredNames

  for (const [from, to] of [
    ["origin_remote_id", "origin_remote"],
    ["origin_project_id", "origin_project"],
    ["origin_session_id", "origin_session"],
  ])
    yield* sql.unsafe(`ALTER TABLE session RENAME COLUMN ${from} TO ${to}`)

  for (const [from, to] of [
    ["actor_session_id", "from_session"],
    ["actor_agent", "from_agent"],
    ["actor_title", "from_title"],
    ["actor_machine", "from_machine"],
  ])
    yield* sql.unsafe(`ALTER TABLE outbox RENAME COLUMN ${from} TO ${to}`)
  yield* sql`DROP TABLE inbox`

  for (const statement of CORE_PROJECTION_SCHEMA.filter((s) => /^CREATE TABLE inbox |ON inbox \(/.test(s)))
    yield* sql.unsafe(inboxBeforeStoredNames(statement.replace("('session', 'plugin'", "('agent', 'plugin'")))

  for (const [index, [aggregate, type, data]] of oldEvents.entries()) {
    yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${aggregate}, 1)
      ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
    yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
      VALUES (${`evt_${String(index).padStart(12, "0")}EEEEEEEEEEEEEE`}, ${aggregate}, (SELECT seq FROM event_sequence WHERE aggregate_id = ${aggregate}), 1000,
        ${type}, ${JSON.stringify(data)})`
  }

  yield* sql`INSERT INTO project (id, directory) VALUES (${PROJECT}, '/p')`
  yield* sql`INSERT INTO remote (id, name, connected_at) VALUES (${REMOTE}, 'mb', 1000)`
  yield* sql`INSERT INTO session (id, project_id, agent, title, directory, created_at, harness, runtime)
    VALUES (${LEAD}, ${PROJECT}, 'general', 'lead', '/p', 1000, 'pi', 'herdr')`
  yield* sql`INSERT INTO session (id, project_id, agent, title, directory, origin_remote, origin_project, origin_session,
      created_at, active_at, harness, runtime)
    VALUES (${HOSTED}, ${PROJECT}, 'general', 'hosted', '/p', ${REMOTE}, ${OTHER}, ${AWAY}, 1000, 1000, 'pi', 'herdr')`
  yield* sql`INSERT INTO inbox (recipient_session_id, id, sender_type, sender_session_id, sender_title, sender_key,
      content, status, enqueued_at)
    VALUES (${HOSTED}, 1, 'agent', ${LEAD}, 'lead', ${`/${LEAD}`}, 'hi', 'pending', 1000)`
  yield* sql`INSERT INTO outbox (id, seq, remote_id, session_id, recipient, kind, content, from_session, from_agent,
      from_title, created_at)
    VALUES (${OUTBOX}, 2, ${REMOTE}, ${HOSTED}, ${AWAY}, 'send', 'done', ${HOSTED}, 'general', 'hosted', 1000)`
})

describe("20261210000000_actor_names", () => {
  it.effect(
    "a database of the previous shape gets the new column names and the session actor value, keeps its version 1 events as written, and its read model equals a replay of them",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeActorNames
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(
          yield* sql`SELECT id, origin_machine_id, origin_project_id, origin_session_id FROM session ORDER BY id`,
          [
            { id: HOSTED, originMachineId: REMOTE, originProjectId: OTHER, originSessionId: AWAY },
            { id: LEAD, originMachineId: null, originProjectId: null, originSessionId: null },
          ],
        )
        assert.deepStrictEqual(
          yield* sql`SELECT actor_session_id, actor_agent, actor_title, actor_machine FROM outbox`,
          [{ actorSessionId: HOSTED, actorAgent: "general", actorTitle: "hosted", actorMachine: null }],
        )
        assert.deepStrictEqual(yield* sql`SELECT sender_type, sender_session_id, sender_key FROM inbox`, [
          { senderType: "session", senderSessionId: LEAD, senderKey: `/${LEAD}` },
        ])
        assert.deepStrictEqual(
          (yield* sql<{ type: string; data: string }>`SELECT type, data FROM event ORDER BY position`).map((row) => [
            row.type,
            JSON.parse(row.data),
          ]),
          oldEvents.map(([, type, data]) => [type, data]),
        )
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )
})
