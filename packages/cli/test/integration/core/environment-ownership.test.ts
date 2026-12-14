import { assert, describe, it } from "@effect/vitest"
import { services as platformServices } from "@vibest/cli/vibestd/platform.bun"
import { sqlite } from "@vibest/cli/vibestd/sqlite.bun"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import {
  AUTOMATION_SCHEMA,
  BASELINE_MIGRATIONS,
  BASELINE_PROJECTION_SCHEMA,
  LOG_SCHEMA,
} from "@vibest/core/database/schema.sql"
import { databaseWithBusAndSql, session, testIdentity } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { Identifier } from "@vibest/schema/identifier"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect, Layer, Path, type Schema } from "effect"
import { SqlClient } from "effect/sql"

const L = testIdentity.id
const P = Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
const Q = Environment.Id.make("cccccccc-cccc-4ccc-8ccc-cccccccccccc")
const A = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const B = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
const C = Session.Id.make("ses_cccccccccccc0000000000000C")
const projectId = Project.Id.make("prj_1111111111110000000000000P")
const ref = (environmentId: Environment.Id, sessionId = A) => ({ environmentId, sessionId })
const actor = (environmentId: Environment.Id) => ({ type: "session" as const, ...ref(environmentId) })

const replay = (sql: SqlClient.SqlClient) =>
  equalToReplay(sql).pipe(Effect.provide(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))))

const memory = () => IssueStore.layer.pipe(Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)))

const services = Effect.all({
  sql: SqlClient.SqlClient,
  bus: Bus.Service,
  inbox: InboxStore.Service,
  sessions: SessionStore.Service,
  remote: RemoteStore.Service,
})

const appendTo = (sql: SqlClient.SqlClient) => {
  let counter = 0

  return (aggregate: string, type: string, data: Schema.JsonObject, created = 1) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ seq: number }>`INSERT INTO event_sequence VALUES (${aggregate},1)
      ON CONFLICT (aggregate_id) DO UPDATE SET seq=seq+1 RETURNING seq`

      const id = `evt_${Identifier.encode(false, created, ++counter, "00000000000000")}`
      yield* sql`INSERT INTO event (id,aggregate_id,seq,created,type,data)
        VALUES (${id},${aggregate},${row!.seq},${created},${type},${JSON.stringify(data)})`
    })
}

const created = { projectId, title: "A", directory: "", agent: "general", runtime: "test", harness: "pi" }

const item = (environmentId: Environment.Id, id: string) => ({
  id,
  environmentId,
  recipient: A,
  sender: A,
  environmentName: "same",
  text: "hello",
  type: "send" as const,
  actor: actor(environmentId),
})

describe("Environment ownership", () => {
  it.effect("lists local, unknown and duplicate-label owners without replacing any UUID with a label", () =>
    Effect.gen(function* () {
      const { sessions, remote, sql } = yield* services
      yield* sessions.insertSession(session(A), projectId)
      yield* sessions.insertSession(session(B), projectId)

      const after = (owner: string) =>
        sessions.listSessions({ stopped: true, page: { limit: 1, after: [1, B, owner] } })

      assert.deepStrictEqual(
        (yield* after("00000000-0000-4000-8000-000000000000")).map((s) => s.id),
        [B],
      )
      assert.deepStrictEqual(yield* after(L), [])
      assert.deepStrictEqual(yield* after(Q), [])
      const target = { type: "ssh" as const, destination: "host" }
      const name = Environment.Name.make(testIdentity.name)
      yield* remote.addEnvironment({ environmentId: P, name, target })
      const edges = [ref(L, B), ref(P, B), ref(Q, B)].map((to) => ({ from: ref(L), to }))
      yield* sessions.linkSessions(edges)
      const expected = edges.map((edge) => edge.to)
      assert.deepStrictEqual((yield* sessions.sessionEdges([A])).get(A), expected)
      yield* remote.addEnvironment({ environmentId: Q, name, target })
      assert.deepStrictEqual((yield* sessions.sessionEdges([A])).get(A), expected)
      yield* remote.removeEnvironment(P)
      assert.deepStrictEqual((yield* sessions.sessionEdges([A])).get(A), expected)
      yield* sessions.unlinkSessions([edges[1]!])
      assert.deepStrictEqual((yield* sessions.sessionEdges([A])).get(A), [ref(L, B), ref(Q, B)])
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("upgrades a pending run and retries runs, sends and transfers after reopening a mixed history", () =>
    Effect.gen(function* () {
      const file = (yield* Path.Path).join(yield* tempDirectory("vibest-environment-owner-"), "vibest.db")
      const historicalId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

      const legacy = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient

        for (const ddl of [...LOG_SCHEMA, ...BASELINE_PROJECTION_SCHEMA, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(ddl)

        for (const id of BASELINE_MIGRATIONS) yield* sql`INSERT INTO migration VALUES (${id},1)`
        yield* sql`INSERT INTO kv VALUES ('event_log',${Q})`
        const append = appendTo(sql)
        yield* append(A, "session.created.3", { ...created, sessionId: A })
        yield* append(B, "session.inbox.enqueued.3", {
          sessionId: B,
          messageId: 1,
          sender: { type: "session", sessionId: A, machine: "old" },
          requestId: P + ":handoff:old",
          text: "pending run",
          delivery: "queue",
        })
        yield* append(B, "session.created.3", {
          ...created,
          sessionId: B,
          messageId: 1,
          origin: { machineId: P, projectId, sessionId: A },
        })
        yield* sql`INSERT INTO session (id,project_id,agent,title,directory,created_at,harness,runtime,active_at,
          origin_machine_id,origin_project_id,origin_session_id,message_id)
          VALUES (${B},${projectId},'general','A','',1,'pi','test',1,${P},${projectId},${A},1)`
        yield* sql`INSERT INTO inbox (recipient_session_id,id,sender_type,sender_session_id,sender_machine,sender_key,
          request_id,text,status,enqueued_at) VALUES (${B},1,'session',${A},'old',${"old/" + A},${P + ":handoff:old"},'pending run','pending',1)`
        yield* append(P, "remote.seen.2", { machineId: P, name: "old" })
        yield* append(P, "remote.outbox.queued.3", {
          machineId: P,
          itemId: historicalId,
          sessionId: A,
          recipientSessionId: A,
          type: "send",
          text: "held",
        })
        yield* append(A, "session.linked.3", { sessionId: A, toMachineId: P, toSessionId: A })
        yield* sql`INSERT INTO session (id,project_id,agent,title,directory,created_at,harness,runtime) VALUES (${A},${projectId},'general','A','',1,'pi','test')`
        yield* sql`INSERT INTO remote VALUES (${P},'old',1,'')`
        yield* sql`INSERT INTO session_edge VALUES (${A},${P},${A})`
        yield* sql`INSERT INTO outbox (id,seq,machine_id,session_id,recipient_session_id,type,text,created_at) VALUES (${historicalId},2,${P},${A},${A},'send','held',1)`

        return yield* sql`SELECT * FROM event ORDER BY position`
      }).pipe(Effect.provide(sqlite(file)))

      const sent = yield* Effect.gen(function* () {
        const { sql, remote } = yield* services
        assert.isUndefined(yield* replay(sql))
        yield* remote.ackOutbox(P, [historicalId])
        assert.deepStrictEqual(yield* remote.outboxOf(P), [])
        assert.deepStrictEqual(yield* sql`SELECT acked_at FROM outbox`, [{ ackedAt: null }])
        yield* remote.sendToLinkedRemote(A, P, A, "new", "retry")
        assert.strictEqual(yield* remote.receiveRemoteItem(item(P, "received")), "queued")

        return (yield* remote.outboxOf(P))[0]!.id
      }).pipe(Effect.provide(databaseWithBusAndSql(sqlite(file))))

      yield* Effect.gen(function* () {
        const { remote, sql, sessions } = yield* services
        assert.strictEqual(
          (yield* sessions.runByRequest(projectId, "handoff:old", undefined, { ...ref(P), projectId }))?.id,
          B,
        )
        assert.deepStrictEqual(yield* sessions.waitQueue(B), [B])
        assert.strictEqual(yield* sessions.admitProcess(B, { harness: "pi", runtime: "test" }, undefined), 1)
        assert.deepStrictEqual(yield* sessions.waitQueue(B), [])
        assert.strictEqual(yield* remote.receiveRemoteItem(item(P, "received")), "duplicate")
        yield* remote.sendToLinkedRemote(A, P, A, "again", "retry")
        yield* remote.sendToLinkedRemote(A, P, A, "old", historicalId)
        const rows = yield* remote.outboxOf(P)
        assert.deepStrictEqual(
          rows.map((row) => row.id),
          [sent],
        )
        yield* remote.ackOutbox(P, [sent])
        assert.deepStrictEqual(yield* sql`SELECT * FROM event ORDER BY position LIMIT ${legacy.length}`, legacy)
        assert.isUndefined(yield* replay(sql))
      }).pipe(Effect.provide(databaseWithBusAndSql(sqlite(file))))
    }).pipe(Effect.provide(platformServices)),
  )

  it.effect("only the local handoff notice stays out of admission and history and takes priority alone", () =>
    Effect.gen(function* () {
      const { sql, bus, sessions, inbox } = yield* services
      yield* sessions.insertSession(session(A, { terminal: null }), projectId)
      const carrier = { harness: "pi", runtime: "test", actor: { type: "user" as const } }
      yield* sessions.switchCarrier(A, carrier, "handoff instructions", "interrupted")
      assert.deepStrictEqual(yield* sessions.waitQueue(A), [])
      yield* inbox.insertSend(A, "ordinary", actor(P), undefined, "steer")
      yield* inbox.insertSend(A, "retry", actor(P), "handoff:1")
      yield* inbox.insertSend(A, "mixed", actor(P), "HaNdOfF:retry")
      yield* inbox.insertSend(A, "not a handoff", { type: "vibest" }, "handoff:next")
      yield* bus.transaction(
        bus.publish(
          SessionEvent.InboxEnqueued,
          {
            sessionId: A,
            messageId: 6,
            sender: { type: "vibest" },
            sourceEnvironmentId: P,
            requestId: "handoff:9",
            text: "remote notice",
            delivery: "queue",
          },
          { at: 9 },
        ),
      )
      assert.deepStrictEqual(yield* sessions.waitQueue(A), [A])
      const pending = yield* inbox.pendingInbox(A)
      assert.deepStrictEqual(
        pending.map((row) => row.id),
        [1, 2, 3, 4, 5, 6],
      )
      assert.deepStrictEqual(
        (yield* inbox.pendingBefore(A, Number.MAX_SAFE_INTEGER)).map((row) => row.id),
        [2, 3, 4, 5, 6],
      )
      assert.deepStrictEqual(
        (yield* inbox.takeInbox(A, undefined))?.map((row) => row.id),
        [1],
      )
      yield* inbox.setInboxStatus(A, [1], "delivered", "delivering", 1)
      assert.deepStrictEqual(
        (yield* inbox.takeInbox(A, undefined))?.map((row) => row.id),
        [2],
      )
      yield* inbox.setInboxStatus(A, [2], "delivered", "delivering", 1)
      assert.deepStrictEqual(
        (yield* inbox.takeInbox(A, undefined))?.map((row) => row.id),
        [3, 4, 5, 6],
      )
      yield* inbox.setInboxStatus(A, [3, 4, 5, 6], "delivered", "delivering", 1)
      const received = (yield* sessions.sessionRecord(A, 0)).entries
      assert.deepStrictEqual(
        received.flatMap((entry) => (entry.kind === "received" ? [entry.text] : [])),
        pending.slice(1).map((row) => row.text),
      )
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("replays the creation prefix before the reverse edge and never upgrades a later unproven re-link", () =>
    Effect.gen(function* () {
      const { sql, bus, inbox, sessions } = yield* services
      const append = appendTo(sql)
      yield* append(A, "session.created.3", { ...created, sessionId: A })
      yield* append(B, "session.created.3", { ...created, sessionId: B, parentSessionId: A })
      const link = { sessionId: A, toSessionId: B }
      yield* append(A, "session.linked.3", link)
      yield* bus.rebuild
      assert.isTrue(yield* inbox.maySend(A, B))
      assert.isFalse(yield* inbox.maySend(B, A))
      yield* append(B, "session.linked.3", { sessionId: B, toSessionId: A })
      yield* append(A, "session.unlinked.3", link)
      yield* append(A, "session.linked.3", link)
      yield* bus.rebuild
      assert.isFalse(yield* inbox.maySend(A, B))
      assert.isTrue(yield* inbox.maySend(B, A))
      yield* sessions.linkSessions([{ from: ref(P), to: ref(L, B) }])
      assert.isFalse(yield* inbox.maySend(A, B))
      assert.deepStrictEqual(yield* sessions.linkedFromPeer(P, A), [B])
      assert.deepStrictEqual(yield* sessions.linkedFromPeer(Q, A), [])
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("a reused name cannot grant membership or a retry; only the creation join proves a remote task", () =>
    Effect.gen(function* () {
      const { sql, bus, inbox, sessions, remote } = yield* services
      const issues = yield* IssueStore.Service
      const append = appendTo(sql)
      const name = "same"
      const issueId = "iss_1111111111110000000000000I"
      const sender = { type: "session", machine: name, sessionId: A }
      const message = { sender, delivery: "queue", messageId: 1, text: "unchanged" }
      const token = P + ":" + "opaque:".repeat(48)
      yield* append(name, "machine.added.1", { name, target: "one", remote: P })
      yield* append(name, "machine.removed.1", { name })
      yield* append(name, "machine.added.3", { name, target: { type: "ssh", destination: "two" }, machineId: Q })
      yield* append(name, "machine.connected.1", { name }, 4)
      yield* append(A, "session.created.3", { ...created, sessionId: A })
      yield* append(B, "session.inbox.enqueued.3", { ...message, sessionId: B, requestId: P + ":" + token })
      yield* append(B, "session.created.3", {
        ...created,
        sessionId: B,
        messageId: 1,
        origin: { machineId: P, projectId, sessionId: A },
      })
      yield* append(A, "session.inbox.enqueued.3", { ...message, sessionId: A, requestId: "prior" })
      yield* append(A, "session.inbox.enqueued.3", { ...message, sessionId: A, messageId: 2, transferId: "unknown" })
      yield* append(projectId, "project.issue.created.2", {
        projectId,
        issueId,
        number: 1,
        title: "plan",
        status: "todo",
        sessions: [name + "/" + A, A],
        artifacts: [],
        actor: { type: "user" },
      })
      const original = yield* sql`SELECT * FROM event ORDER BY position`
      yield* bus.rebuild
      assert.isUndefined(yield* remote.environment(P))
      assert.strictEqual((yield* remote.environment(Q))?.connectedAt, 4)
      yield* remote.addEnvironment({
        environmentId: P,
        name: Environment.Name.make(name),
        target: { type: "ssh", destination: "new" },
      })
      assert.lengthOf(yield* remote.environments, 2)
      assert.strictEqual((yield* sessions.runByRequest(projectId, token, undefined, { ...ref(P), projectId }))?.id, B)
      assert.strictEqual((yield* Effect.flip(inbox.insertSend(A, "retry", actor(Q), "prior")))._tag, "RequestConflict")
      assert.strictEqual(yield* remote.receiveRemoteItem(item(Q, "unknown")), "held")
      yield* sessions.linkSessions([{ from: ref(L), to: ref(Q) }])
      assert.strictEqual(yield* remote.receiveRemoteItem({ ...item(Q, "new"), requestId: "prior" }), "held")

      const edit = yield* issues.update(
        projectId,
        issueId,
        { removeSessions: [ref(L)], addSessions: [ref(P)] },
        { type: "user" },
      )

      assert.deepStrictEqual(edit.sessions, [ref(P)])
      assert.deepStrictEqual(yield* sql`SELECT sessions FROM issue`, [
        { sessions: JSON.stringify([{ unresolved: { name, sessionId: A } }, ref(P)]) },
      ])
      assert.deepStrictEqual(yield* sql`SELECT * FROM event ORDER BY position LIMIT ${original.length}`, original)
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("scopes send, run and transfer retries and matches incoming grants by both owners", () =>
    Effect.gen(function* () {
      const { sql, inbox, sessions, remote } = yield* services
      yield* sessions.insertSession(session(A), projectId)
      const request = "retry:one"

      for (const owner of [L, P, Q]) {
        assert.isTrue((yield* inbox.sendOnce(A, "send", actor(owner), request))?.queued)
        assert.isFalse((yield* inbox.sendOnce(A, "send", actor(owner), request))?.queued)
      }

      const run = { request, task: "go", origin: { ...ref(P), projectId } }
      assert.isTrue(yield* sessions.insertSession(session(B), projectId, run))
      assert.strictEqual((yield* sessions.runByRequest(projectId, request, undefined, run.origin))?.id, B)
      const other = { ...run, origin: { ...ref(P, B), projectId } }
      assert.strictEqual(
        (yield* Effect.flip(sessions.runByRequest(projectId, request, undefined, other.origin)))._tag,
        "RequestConflict",
      )
      assert.strictEqual(
        (yield* Effect.flip(sessions.insertSession(session(C), projectId, other)))._tag,
        "RequestConflict",
      )
      assert.isTrue(yield* sessions.insertSession(session(C), projectId, { ...run, origin: { ...ref(Q), projectId } }))
      const edge = { from: ref(P), to: ref(L) }
      yield* sessions.linkSessions([edge])
      assert.strictEqual(yield* remote.receiveRemoteItem(item(P, "one")), "queued")
      assert.strictEqual(yield* remote.receiveRemoteItem(item(Q, "one")), "ungranted")
      yield* sessions.linkSessions([{ from: ref(L), to: ref(Q, B) }])
      assert.strictEqual(yield* remote.receiveRemoteItem({ ...item(Q, "one"), type: "notice" }), "queued")
      yield* sessions.unlinkSessions([edge])
      assert.strictEqual(yield* remote.receiveRemoteItem(item(P, "one")), "duplicate")
      assert.strictEqual(yield* remote.receiveRemoteItem(item(P, "two")), "ungranted")
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("shares a sender's first receipt across recipients and delivery paths without consuming notice keys", () =>
    Effect.gen(function* () {
      const { sql, inbox, sessions, remote } = yield* services
      yield* sessions.insertSession(session(A), projectId)
      yield* sessions.insertSession(session(B), projectId)
      yield* sessions.linkSessions([A, B].map((id) => ({ from: ref(P), to: ref(L, id) })))
      const send = { ...item(P, "transfer"), requestId: "retry" }
      yield* inbox.insertSend(A, send.text, actor(P), send.requestId)
      assert.strictEqual(yield* remote.receiveRemoteItem(send), "duplicate")
      assert.strictEqual(yield* remote.receiveRemoteItem({ ...send, recipient: B }), "duplicate")
      assert.isEmpty(yield* inbox.pendingInbox(B))
      const next = { ...send, requestId: "next" }
      assert.strictEqual(yield* remote.receiveRemoteItem({ ...next, type: "notice", id: "notice" }), "queued")
      assert.isFalse(yield* inbox.queuedFrom({ type: "vibest" }, next.requestId))
      assert.strictEqual(yield* remote.receiveRemoteItem(next), "queued")
      assert.isFalse((yield* inbox.sendOnce(A, next.text, actor(P), next.requestId))?.queued)
      assert.strictEqual(yield* remote.receiveRemoteItem({ ...next, id: "again" }), "duplicate")
      assert.lengthOf(yield* inbox.pendingInbox(A), 3)
      yield* sessions.archive(A)
      const dropped = { ...send, id: "dropped", requestId: "archived" }
      assert.strictEqual(yield* remote.receiveRemoteItem(dropped), "queued")
      assert.isTrue(yield* inbox.queuedFrom(actor(P), dropped.requestId))
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("reserves historical send IDs locally without claiming the caller supplied them", () =>
    Effect.gen(function* () {
      const { sql, bus, remote } = yield* services
      const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
      yield* appendTo(sql)(P, "remote.outbox.queued.3", {
        machineId: P,
        itemId: id,
        sessionId: A,
        recipientSessionId: B,
        type: "send",
        text: "old",
      })
      yield* bus.rebuild
      assert.deepStrictEqual(yield* sql`SELECT request_id FROM outbox`, [{ requestId: id }])
      assert.isNull((yield* remote.outboxOf(P))[0]!.requestId)
    }).pipe(Effect.provide(memory())),
  )

  it.effect("separates item and request IDs, permits equal IDs across owners, and preserves ACKs on retry", () =>
    Effect.gen(function* () {
      const { sql, sessions, remote } = yield* services
      yield* sessions.insertSession(session(A), projectId)
      yield* remote.noteRemote({ id: P, name: "same", callsMe: "x" })
      yield* sessions.linkSessions([{ from: ref(L), to: ref(P) }])
      const send = remote.sendToLinkedRemote(A, P, A, "test", "opaque:request")
      assert.deepStrictEqual(yield* send, { sent: A })
      const rows = yield* remote.outboxOf(P)
      assert.lengthOf(rows, 1)
      const id = rows[0]!.id
      assert.notStrictEqual(id, "opaque:request")
      assert.strictEqual(rows[0]!.actor?.environmentId, L)
      assert.isTrue(yield* remote.sentToPeer(A, P, A))
      assert.isFalse(yield* remote.sentToPeer(A, Q, A))
      assert.isFalse(yield* remote.sentToPeer(A, P, B))
      yield* remote.ackOutbox(Q, [id])
      assert.deepStrictEqual(yield* remote.outboxOf(P), rows)
      yield* remote.ackOutbox(P, [id])
      assert.isFalse(yield* remote.sentToPeer(A, P, A))
      yield* send
      assert.deepStrictEqual(yield* remote.outboxOf(P), [])
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )
})

describe("project", () => {
  it.effect("a replay reaching an event type no domain registered a projector for fails and names it", () =>
    Effect.gen(function* () {
      yield* open(testIdentity.id)
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES ('evt_000000000000Unprojected000', ${P}, 1, 1, 'remote.seen.1', ${JSON.stringify({ remoteId: P, name: "a" })})`
      const error = yield* (yield* Bus.Service).rebuild.pipe(Effect.flip)
      assert.strictEqual(error._tag, "InvalidDurableEvent")
      assert.include(error.message, `event ${P} 1: remote.seen.2 has no projector`)
    }).pipe(Effect.provide(Bus.layer.pipe(Layer.provideMerge(Layer.fresh(memorySqlite))))),
  )
})
