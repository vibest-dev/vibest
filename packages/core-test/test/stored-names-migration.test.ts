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
    "project.repositories_changed.1",
    { projectId: PROJECT, repositories: [{ path: "/p", remote: "git@x:q.git" }] },
  ],
  ["mb", "machine.added.1", { name: "mb", target: "root@mb", remote: REMOTE }],
  ["mb", "machine.connected.1", { name: "mb" }],
  [REMOTE, "remote.seen.1", { remoteId: REMOTE, name: "mb" }],
  [LEAD, "session.created.1", created(LEAD, "lead")],
  [
    HOSTED,
    "session.created.2",
    { ...created(HOSTED, "hosted"), parent: LEAD, origin: { remoteId: REMOTE, projectId: OTHER, sessionId: AWAY } },
  ],
  [LEAD, "session.renamed.1", { sessionId: LEAD, name: "leader" }],
  [LEAD, "session.directory_changed.1", { sessionId: LEAD, directory: "/q" }],
  [LEAD, "session.linked.2", { sessionId: LEAD, to: AWAY, remote: REMOTE }],
  [
    LEAD,
    "process.started.1",
    { sessionId: LEAD, processId: 1, harness: "pi", runtime: "herdr", routing: oldRouting, resume: "h1" },
  ],
  [LEAD, "process.updated.1", { sessionId: LEAD, processId: 1, conversation: "h2" }],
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
    "a database of the previous shape gets the machine and identity column names and the routing in its current keys, keeps its earlier events as written, and its read model equals a replay of them",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedBeforeStoredNames
        yield* open()

        assert.strictEqual(yield* inspectSchema(), "ready")
        assert.deepStrictEqual(yield* sql`SELECT path, identity FROM project_repository`, [
          { path: "/p", identity: "git@x:q.git" },
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT id, title, directory, parent_session_id, origin_machine_id FROM session ORDER BY id`,
          [
            { id: HOSTED, title: "hosted", directory: "/p", parentSessionId: LEAD, originMachineId: REMOTE },
            { id: LEAD, title: "leader", directory: "/q", parentSessionId: null, originMachineId: null },
          ],
        )
        assert.deepStrictEqual(yield* sql`SELECT from_session_id, to_machine_id, to_session_id FROM session_edge`, [
          { fromSessionId: LEAD, toMachineId: REMOTE, toSessionId: AWAY },
        ])
        assert.deepStrictEqual(yield* sql`SELECT name, machine_id, connected_at FROM machine`, [
          { name: "mb", machineId: REMOTE, connectedAt: 1000 },
        ])
        assert.deepStrictEqual(yield* sql`SELECT id, machine_id, session_id, type FROM outbox`, [
          { id: OUTBOX, machineId: REMOTE, sessionId: HOSTED, type: "send" },
        ])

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
