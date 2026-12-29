import { assert, describe, it } from "@effect/vitest"
import { databaseWithSql, place, session, testIdentity } from "@vibest/core/fakes/db"
import { rootPending, projectOf } from "@vibest/core/fakes/directory"
import { AGY, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { systemPrompt } from "@vibest/core/session/system-prompt"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const memory = <A, E>(
  program: Effect.Effect<
    A,
    E,
    ProjectStore.Service | SessionStore.Service | InboxStore.Service | RemoteStore.Service | SqlClient.SqlClient
  >,
) => program.pipe(Effect.provide(databaseWithSql(memorySqlOnly)))

const local = (sessionId: Session.Id) => ({ sessionId, environmentId: testIdentity.id })
const A = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const B = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
const X = Session.Id.make("ses_cccccccccccc0000000000000C")

const setup = Effect.gen(function* () {
  const db = {
    session: yield* SessionStore.Service,
    inbox: yield* InboxStore.Service,
    remote: yield* RemoteStore.Service,
  }

  const project = yield* projectOf("r")
  const entry = yield* db.session.startRoot(project, "pi", place, { agent: "coordinator" })
  yield* db.session.insertSession(session(A), project, { cwd: "/w", task: "a", parentSessionId: entry.sessionId })

  return { db, project, entryId: entry.sessionId }
})

const linkNotice = (partners: string) => noticeEnvelope(`You can now message: ${partners}`)

describe("session link notices", () => {
  it.effect("a working Pi takes its notice during the turn; Antigravity takes its notice afterwards", () =>
    memory(
      Effect.gen(function* () {
        const store = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const project = yield* projectOf("r")
        yield* store.insertSession(session(A, { name: "Write part 1", harnessId: PULLING_PI.id }), project)
        yield* store.insertSession(session(B, { name: "Write part 2", harnessId: AGY.id }), project)

        for (const id of [A, B]) {
          const { execution } = yield* store.startExecution(id, 1)
          yield* store.acceptExecution(id, execution)
        }

        const edges = [
          { from: local(A), to: local(B) },
          { from: local(B), to: local(A) },
        ]

        yield* store.linkSessions(edges)
        yield* store.linkSessions(edges)
        yield* store.unlinkSessions(edges)

        const turn = yield* inbox.takeInbox(A, undefined, "turn")
        assert.deepStrictEqual(
          turn?.rows.map((row) => row.text),
          [linkNotice(`${B} (agent Write part 2)`)],
        )
        assert.isUndefined(yield* inbox.takeInbox(B, undefined, "turn"))
        const busy = yield* store.openExecution(B)
        assert.isDefined(busy)
        yield* store.closeExecution(B, busy!, "completed")
        yield* TestClock.adjust("6 minutes")
        const next = yield* inbox.takeInbox(B, undefined)
        assert.deepStrictEqual(
          next?.rows.map((row) => row.text),
          [linkNotice(`${A} (agent Write part 1)`)],
        )
      }),
    ),
  )

  it.effect("three idle sessions get one list each, except the session that linked them", () =>
    memory(
      Effect.gen(function* () {
        const { db, project } = yield* setup
        yield* db.session.insertSession(session(B, { name: "Build" }), project)
        yield* db.session.insertSession(session(X, { name: "Review" }), project)
        const all = [A, B, X].map(local)
        const edges = all.flatMap((from) => all.flatMap((to) => (from === to ? [] : [{ from, to }])))
        yield* db.session.linkSessions(edges, { type: "session", ...local(X) })

        assert.isEmpty(yield* db.inbox.pendingInbox(X))
        const rows = yield* db.inbox.pendingInbox(A)
        assert.lengthOf(rows, 1)
        assert.deepInclude(rows[0]!, {
          sender: { type: "vibest" },
          delivery: "queue",
          text: linkNotice(`${B} (agent Build), ${X} (agent Review)`),
        })
        assert.deepStrictEqual(
          (yield* db.inbox.pendingInbox(B)).map((row) => row.text),
          [linkNotice(`${A} (agent n), ${X} (agent Review)`)],
        )
      }),
    ),
  )

  it.effect("stopped and waiting sessions learn their links at launch, without a wake-up", () =>
    memory(
      Effect.gen(function* () {
        const { db, project } = yield* setup
        yield* db.session.insertSession(session(B), project)
        yield* db.session.stopProcess(B, { type: "user" })
        yield* db.session.insertSession(session(X, { terminal: null }), project)
        yield* db.session.linkSessions([B, X].map((id) => ({ from: local(id), to: local(A) })))

        assert.isEmpty(yield* db.inbox.pendingInbox(A))

        for (const id of [B, X]) {
          assert.isEmpty(yield* db.inbox.pendingInbox(id))
          assert.isEmpty(yield* db.session.waitQueue(id))
          assert.deepStrictEqual(yield* db.session.linkedTargets(id), [{ id: A, label: "agent n" }])
        }
      }),
    ),
  )
})

describe("sends from sessions", () => {
  it.effect("an outbound transfer id is not proof that the same id was received", () =>
    memory(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const { db, project, entryId } = yield* setup
        const remoteId = Environment.Id.make("11111111-1111-4111-8111-111111111111")
        const remote = Session.Id.make("ses_dddddddddddd0000000000000D")
        const request = "11111111-1111-4111-8111-111111111112"

        yield* db.remote.noteRemote({ id: remoteId, name: "remote-b", callsMe: "" })
        yield* db.session.insertSession(session(B), project, { cwd: "/w", task: "child" })
        yield* db.remote.sendToRemote(B, remoteId, remote, "orig", request)
        const id = (yield* db.remote.outboxOf(remoteId))[0]!.id
        yield* db.remote.ackOutbox(remoteId, [id])

        yield* db.session.linkSessions([{ from: local(entryId), to: { sessionId: remote, environmentId: remoteId } }])

        const back = {
          id,
          environmentId: remoteId,
          recipient: entryId,
          type: "send" as const,
          sender: remote,
          environmentName: "remote-b",
          actor: { type: "session" as const, sessionId: remote, environmentId: remoteId },
          text: "orig",
        }

        assert.strictEqual(yield* db.remote.receiveRemoteItem(back), "queued")
        assert.deepStrictEqual(yield* sql<{ n: number }>`SELECT count(*) AS n FROM inbox WHERE transfer_id = ${id}`, [
          { n: 1 },
        ])
        assert.strictEqual(yield* db.remote.receiveRemoteItem(back), "duplicate")
      }),
    ),
  )

  it.effect("a send to the root session waits as a pending row like a send to any session", () =>
    memory(
      Effect.gen(function* () {
        const { db, project, entryId } = yield* setup
        assert.isDefined(yield* db.inbox.sendOnce(entryId, "hello", { type: "session", ...local(A) }))
        assert.deepStrictEqual(
          (yield* rootPending(db.session, db.inbox, project)).map((r) => [r.sender, r.recipient]),
          [[{ type: "session", ...local(A), agent: session(A).agent, title: session(A).name }, entryId]],
        )
      }),
    ),
  )

  it.effect(
    "a session may send to the session that started it and to the sessions it started, and to no one else",
    () =>
      memory(
        Effect.gen(function* () {
          const { db, project, entryId } = yield* setup
          yield* db.session.insertSession(session(B), project, { cwd: "/w", task: "b", parentSessionId: entryId })
          yield* db.session.insertSession(session(X), project, { cwd: "/w", task: "x", parentSessionId: A })
          assert.isFalse(yield* db.inbox.maySend(A, B))
          assert.isFalse(yield* db.inbox.maySend(B, A))
          assert.isFalse(yield* db.inbox.maySend(X, entryId))
          assert.isTrue(yield* db.inbox.maySend(entryId, B))
          assert.isTrue(yield* db.inbox.maySend(B, entryId))
          assert.isTrue(yield* db.inbox.maySend(A, X))
          assert.isTrue(yield* db.inbox.maySend(X, A))
        }),
      ),
  )

  it.effect(
    "insertSession links from/to/with edges and linkSessions/unlinkSessions update directed messaging permissions",
    () =>
      memory(
        Effect.gen(function* () {
          const { db, project, entryId } = yield* setup
          const start = { cwd: "/w", task: "t", parentSessionId: entryId }
          assert.isTrue(
            yield* db.session.insertSession(session(B), project, {
              ...start,
              links: { from: [A] },
            }),
          )
          assert.isTrue(yield* db.inbox.maySend(A, B))
          assert.isFalse(yield* db.inbox.maySend(B, A))
          assert.isEmpty(yield* db.inbox.pendingInbox(B))

          assert.isTrue(
            yield* db.session.insertSession(session(X), project, {
              ...start,
              links: { to: [B], with: [A] },
            }),
          )
          assert.isTrue(yield* db.inbox.maySend(X, B))
          assert.isFalse(yield* db.inbox.maySend(B, X))
          assert.isTrue(yield* db.inbox.maySend(A, X))
          assert.isTrue(yield* db.inbox.maySend(X, A))

          assert.deepStrictEqual(
            (yield* db.inbox.pendingInbox(A)).map((row) => row.text),
            [linkNotice(`${B} (agent n)`), linkNotice(`${X} (agent n)`)],
          )

          for (const id of [entryId, B, X]) assert.isEmpty(yield* db.inbox.pendingInbox(id))

          const targets = yield* db.session.linkedTargets(X, { id: entryId })
          assert.deepStrictEqual(targets.map((t) => t.id).sort(), [A, B].sort())

          const edges = yield* db.session.sessionEdges([A, B, X])
          assert.deepStrictEqual([...(edges.get(X) ?? [])].map((e) => e.sessionId).sort(), [A, B, entryId].sort())

          yield* db.session.linkSessions([{ from: local(B), to: local(X) }])
          assert.isTrue(yield* db.inbox.maySend(B, X))

          yield* db.session.unlinkSessions([{ from: local(A), to: local(X) }])
          assert.isFalse(yield* db.inbox.maySend(A, X))
          assert.isTrue(yield* db.inbox.maySend(X, A))
        }),
      ),
  )

  it.effect("Db.inbox.maySend refuses a session sending to itself", () =>
    memory(
      Effect.gen(function* () {
        const { db, project, entryId } = yield* setup
        assert.isTrue(
          yield* db.session.insertSession(session(B), project, {
            cwd: "/w",
            task: "t",
            parentSessionId: entryId,
          }),
        )
        assert.isFalse(yield* db.inbox.maySend(B, B))
        assert.isFalse(yield* db.inbox.maySend(A, A))
        assert.isFalse(yield* db.inbox.maySend(entryId, entryId))
      }),
    ),
  )

  it.effect(
    "a session whose creator has ended still names it as its creator, and its notices go to the nearest creator above that is running",
    () =>
      memory(
        Effect.gen(function* () {
          const { db, project, entryId } = yield* setup
          yield* db.session.insertSession(session(B), project, { cwd: "/w", task: "b", parentSessionId: A })
          yield* db.session.archive(A)
          assert.deepStrictEqual(yield* db.session.nearestAlive(B), { local: entryId })
          assert.isTrue(yield* db.inbox.maySend(B, A))
          const creator = yield* db.session.creatorLabel(B)
          assert.deepStrictEqual(creator, { id: A, label: `agent ${session(A).name}`, remote: undefined })

          const prompt = systemPrompt({
            agent: "general",
            system: "",
            id: B,
            projectDir: "/w",
            preferences: "",
            memory: "",
            creator,
          })

          assert.include(prompt, `vibest send ${A} -- '<message>'`)
        }),
      ),
  )

  it.effect(
    "a send to the nearest living creator on another machine reaches that machine's outbox from any depth",
    () =>
      memory(
        Effect.gen(function* () {
          const { db, project } = yield* setup
          const remote = Environment.Id.make("11111111-1111-4111-8111-111111111111")
          const reportTo = Session.Id.make("ses_dddddddddddd0000000000000D")
          yield* db.remote.noteRemote({ id: remote, name: "other", callsMe: "" })
          yield* db.session.insertSession(session(B), project, {
            cwd: "/w",
            task: "b",
            origin: { environmentId: remote, projectId: "p", sessionId: reportTo },
          })
          yield* db.session.insertSession(session(X), project, { cwd: "/w", task: "x", parentSessionId: B })
          yield* db.session.archive(B)
          const { execution } = yield* db.session.startExecution(X, 1)
          const heir = yield* db.session.nearestAlive(X)
          assert.deepStrictEqual(heir, { remote, session: reportTo })
          assert.isTrue(yield* db.remote.sendToRemote(X, remote, reportTo, "report"))
          const out = yield* db.remote.outboxOf(remote)
          assert.deepInclude(out[0]!, { type: "send", text: "report", recipientSessionId: reportTo })
          assert.deepStrictEqual(out[0]!.actor, {
            type: "session",
            ...local(X),
            agent: session(X).agent,
            title: session(X).name,
          })
          assert.isFalse(
            yield* db.remote.sendToRemote(
              X,
              Environment.Id.make("22222222-2222-4222-8222-222222222222"),
              reportTo,
              "report",
            ),
          )
          assert.isTrue(
            yield* db.remote.sendToRemote(X, remote, reportTo, "again", "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d"),
          )
          assert.isTrue(
            yield* db.remote.sendToRemote(X, remote, reportTo, "again", "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d"),
          )
          assert.lengthOf(yield* db.remote.outboxOf(remote), 2)
          yield* db.remote.ackOutbox(
            remote,
            (yield* db.remote.outboxOf(remote)).map((row) => row.id),
          )
          assert.isTrue(
            yield* db.remote.sendToRemote(X, remote, reportTo, "again", "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d"),
          )
          assert.lengthOf(yield* db.remote.outboxOf(remote), 0, "a retry of an acknowledged request is not sent again")
          assert.strictEqual(
            yield* db.inbox.sentIn(X, execution),
            2,
            "both sends count in X's execution, also once acked",
          )
        }),
      ),
  )
})
