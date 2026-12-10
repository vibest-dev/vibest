import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import { inspectSchema, STORED_NAMES_MIGRATION_ID } from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { beforeStoredNames } from "./before-stored-names.ts"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const OTHER = "prj_000000000002AAAAAAAAAAAAAA"
const LEAD = "ses_fffffffffff0BBBBBBBBBBBBBB"
const HOSTED = "ses_ffffffffffe0CCCCCCCCCCCCCC"
const AWAY = "ses_ffffffffffd0DDDDDDDDDDDDDD"
const REMOTE = "11111111-2222-4333-8444-555555555555"
const OUTBOX = "aaaaaaaa-2222-4333-8444-555555555555"
const NOTICE = "bbbbbbbb-2222-4333-8444-555555555555"
const GONE = "ses_ffffffffffc0EEEEEEEEEEEEEE"
const ROUTED = "ses_ffffffffffb0FFFFFFFFFFFFFF"
const storedActor = { type: "agent", session: HOSTED, agent: "general", title: "hosted" }

const created = (sessionId: string, name: string) => ({
  sessionId,
  project: PROJECT,
  agent: "general",
  name,
  directory: "/p",
  harness: "pi",
  runtime: "herdr",
})

const oldRouting = {
  decidedBy: { harness: "router" },
  trace: [{ plugin: "router", hook: "session.create", outcome: "ok", ms: 2, changes: [] }],
}

const oldEvents = [
  [
    PROJECT,
    "project.created.1",
    { projectId: PROJECT, directory: "/p", repositories: [{ path: "/p", remote: "git@x:p.git" }] },
  ],
  [
    PROJECT,
    "project.moved.1",
    { projectId: PROJECT, from: "/p", to: "/r", repositories: [{ path: "/r", remote: "git@x:r.git" }] },
  ],
  [
    PROJECT,
    "project.repositories_changed.1",
    { projectId: PROJECT, repositories: [{ path: "/p", remote: "git@x:q.git" }] },
  ],
  ["mb", "machine.added.1", { name: "mb", target: "root@mb", remote: REMOTE }],
  ["mb", "machine.connected.1", { name: "mb" }],
  ["mc", "machine.added.1", { name: "mc", target: "root@mc", remote: "22222222-2222-4333-8444-555555555555" }],
  ["mc", "machine.removed.1", { name: "mc" }],
  [REMOTE, "remote.seen.1", { remoteId: REMOTE, name: "mb" }],
  [LEAD, "session.created.1", created(LEAD, "lead")],
  [
    HOSTED,
    "session.created.2",
    { ...created(HOSTED, "hosted"), parent: LEAD, origin: { remoteId: REMOTE, projectId: OTHER, sessionId: AWAY } },
  ],
  [ROUTED, "session.created.1", { ...created(ROUTED, "routed"), parent: LEAD, routing: oldRouting }],
  [LEAD, "session.renamed.1", { sessionId: LEAD, name: "leader" }],
  [LEAD, "session.directory_changed.1", { sessionId: LEAD, directory: "/q" }],
  [LEAD, "session.linked.2", { sessionId: LEAD, to: AWAY, remote: REMOTE }],
  [LEAD, "session.linked.1", { sessionId: LEAD, to: HOSTED, actor: storedActor }],
  [LEAD, "session.linked.2", { sessionId: LEAD, to: GONE, remote: REMOTE }],
  [LEAD, "session.unlinked.2", { sessionId: LEAD, to: GONE, remote: REMOTE }],
  [HOSTED, "session.linked.1", { sessionId: HOSTED, to: LEAD }],
  [HOSTED, "session.unlinked.1", { sessionId: HOSTED, to: LEAD, actor: storedActor }],
  [
    LEAD,
    "process.started.1",
    { sessionId: LEAD, processId: 1, harness: "pi", runtime: "herdr", routing: oldRouting, resume: "h1" },
  ],
  [LEAD, "process.updated.1", { sessionId: LEAD, processId: 1, conversation: "h2" }],
  [LEAD, "session.execution.allocated.1", { sessionId: LEAD, executionId: 1, processId: 1 }],
  [LEAD, "session.execution.input.1", { sessionId: LEAD, executionId: 1, typed: "go" }],
  [
    LEAD,
    "session.inbox.enqueued.1",
    { sessionId: LEAD, messageId: 1, sender: storedActor, content: "first", steer: true },
  ],
  [LEAD, "session.inbox.enqueued.2", { sessionId: LEAD, messageId: 2, sender: { type: "user" }, content: "second" }],
  [LEAD, "session.inbox.delivering.1", { sessionId: LEAD, messageId: 2, execution: 1 }],
  [
    ROUTED,
    "session.handoff.1",
    { sessionId: ROUTED, harness: "claude", runtime: "herdr", actor: storedActor, routing: oldRouting },
  ],
  [
    ROUTED,
    "session.handoff.2",
    { sessionId: ROUTED, harness: "pi", runtime: "herdr", actor: { type: "user" }, routing: oldRouting },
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
  [
    REMOTE,
    "remote.outbox.queued.2",
    { remoteId: REMOTE, id: NOTICE, session: HOSTED, recipient: AWAY, kind: "notice", content: "note", execution: 1 },
  ],
  [REMOTE, "remote.outbox.acked.1", { remoteId: REMOTE, ids: [OUTBOX] }],
  [HOSTED, "session.archived.1", { sessionId: HOSTED, actor: storedActor }],
] as const

const seedBeforeStoredNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* open()

  for (const [index, [aggregate, type, data]] of oldEvents.entries()) {
    yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${aggregate}, 1)
      ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
    yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
      VALUES (${`evt_${String(index).padStart(12, "0")}EEEEEEEEEEEEEE`}, ${aggregate}, (SELECT seq FROM event_sequence WHERE aggregate_id = ${aggregate}), 1000,
        ${type}, ${JSON.stringify(data)})`
  }

  yield* (yield* Bus.Service).rebuild
  yield* sql`DELETE FROM migration WHERE id = ${STORED_NAMES_MIGRATION_ID}`

  yield* beforeStoredNames
  yield* sql`UPDATE process SET routing = ${JSON.stringify(oldRouting)}`
})

describe("20261210000001_stored_names", () => {
  it.effect(
    "a database of the previous shape gets the machine, url, text and delivery column names and the routing in its current keys, keeps its earlier events as written, and its read model equals a replay of them",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeStoredNames
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(yield* sql`SELECT path, url FROM project_repository ORDER BY path`, [
          { path: "/p", url: "git@x:q.git" },
          { path: "/r", url: "git@x:r.git" },
        ])
        assert.deepStrictEqual(yield* sql`SELECT id, directory FROM project`, [{ id: PROJECT, directory: "/r" }])
        assert.deepStrictEqual(
          yield* sql`SELECT id, title, directory, parent_session_id, origin_machine_id, ended_at, harness
            FROM session ORDER BY id`,
          [
            {
              id: ROUTED,
              title: "routed",
              directory: "/p",
              parentSessionId: LEAD,
              originMachineId: null,
              endedAt: null,
              harness: "pi",
            },
            {
              id: HOSTED,
              title: "hosted",
              directory: "/p",
              parentSessionId: LEAD,
              originMachineId: REMOTE,
              endedAt: 1000,
              harness: "pi",
            },
            {
              id: LEAD,
              title: "leader",
              directory: "/q",
              parentSessionId: null,
              originMachineId: null,
              endedAt: null,
              harness: "pi",
            },
          ],
        )
        assert.deepStrictEqual(
          yield* sql`SELECT from_session_id, to_machine_id, to_session_id FROM session_edge
          ORDER BY to_session_id`,
          [
            { fromSessionId: LEAD, toMachineId: REMOTE, toSessionId: AWAY },
            { fromSessionId: LEAD, toMachineId: "", toSessionId: HOSTED },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT name, machine_id, connected_at FROM machine`, [
          { name: "mb", machineId: REMOTE, connectedAt: 1000 },
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT id, machine_id, session_id, recipient_session_id, type, text, execution_id, acked_at
            FROM outbox ORDER BY seq`,
          [
            {
              id: OUTBOX,
              machineId: REMOTE,
              sessionId: HOSTED,
              recipientSessionId: AWAY,
              type: "send",
              text: "done",
              executionId: null,
              ackedAt: 1000,
            },
            {
              id: NOTICE,
              machineId: "",
              sessionId: HOSTED,
              recipientSessionId: AWAY,
              type: "notice",
              text: "note",
              executionId: 1,
              ackedAt: null,
            },
          ],
        )
        assert.deepStrictEqual(
          yield* sql`SELECT id, text, delivery, status, recipient_execution_id FROM inbox ORDER BY id`,
          [
            { id: 1, text: "first", delivery: "steer", status: "pending", recipientExecutionId: null },
            { id: 2, text: "second", delivery: "queue", status: "delivering", recipientExecutionId: 1 },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT typed FROM execution`, [{ typed: "go" }])

        const [process] = yield* sql<{ routing: string; harnessSessionId: string }>`SELECT routing, harness_session_id
          FROM process`

        assert.strictEqual(process?.harnessSessionId, "h2")
        assert.deepStrictEqual(JSON.parse(process?.routing ?? ""), {
          decisions: { harness: "router" },
          trace: [{ plugin: "router", hook: "session.create", outcome: "ok", durationMs: 2, changes: [] }],
        })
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
