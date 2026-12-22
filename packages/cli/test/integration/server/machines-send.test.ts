import { assert, describe, it } from "@effect/vitest"
import { inboxOf, peerRow, repoStack, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { withHeaders } from "@vibest/client/unix-http"
import { newSessionId, newUuid } from "@vibest/core/fakes/ids"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { Inbox } from "@vibest/core/inbox"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { EdgeMutual, type Session } from "@vibest/schema/session"
import { Effect, Stream } from "effect"
import { SqlClient, Statement } from "effect/sql"

const outboxCount = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql`SELECT id FROM outbox WHERE acked_at IS NULL`.pipe(Effect.map((r) => r.length)),
)

const inboxCount = (recipient: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`SELECT id FROM inbox WHERE recipient_session_id = ${recipient}`.pipe(Effect.map((r) => r.length)),
  )

type Machine = Effect.Success<ReturnType<typeof repoStack>>

const sendFrom = (machine: Machine, sessionId: string, to: Session.Ref, text: string) =>
  withHeaders(
    machine.raw["server.session"]["session.send"]({
      headers: { [ENVIRONMENT_ID_HEADER]: to.environmentId },
      params: { sessionId: to.sessionId },
      payload: { text },
    }),
    sessionHeaders({ sessionId, projectId: machine.project }),
  )

const exitBeforeTaking = (machine: Machine, sessionId: Session.Id, messages: number) =>
  Effect.gen(function* () {
    const pending = yield* until(machine.db.inbox.pendingInbox(sessionId), (rows) => rows.length === messages)
    const session = (yield* machine.db.session.getSession(sessionId))!

    return yield* machine.run(Effect.flatMap(Inbox.Service, (inbox) => inbox.lost(session, pending, "it exited")))
  })

const linkedPair = Effect.gen(function* () {
  const { net, a, b, entryId, asEntry } = yield* twoMachines()
  const start = { agent: "general", prompt: "work", callerEnv: {} }
  const { sessionId: here } = yield* asEntry(a.raw["server.session"]["session.run"]({ payload: start }))

  const { sessionId: there } = yield* asEntry(
    a.raw["server.session"]["session.run"]({ payload: { ...start, environmentId: b.id } }),
  )

  const onA = { environmentId: a.id, sessionId: here }
  const onB = { environmentId: b.id, sessionId: there }
  yield* asEntry(
    a.raw["server.session"]["session.link"]({
      headers: {},
      payload: { spec: EdgeMutual.make({ sessions: [onA, onB] }) },
    }),
  )

  return { net, a, b, entryId, onA, onB }
})

describe("a message that another environment could not deliver", () => {
  it.effect("goes back once to the session on A that sent it; the creator gets only its own", () =>
    Effect.gen(function* () {
      const { a, b, entryId, onA, onB } = yield* linkedPair
      yield* sendFrom(a, onA.sessionId, onB, "FROM-OTHER")
      yield* sendFrom(a, entryId, onB, "FROM-CREATOR")
      const forCreator = yield* exitBeforeTaking(b, onB.sessionId, 2)
      assert.include(forCreator, "FROM-CREATOR")
      assert.notInclude(forCreator, "FROM-OTHER")
      yield* until(a.run(inboxOf(onA.sessionId)), (rows) => rows.some((row) => row.content.includes("FROM-OTHER")))
      yield* until(b.run(outboxCount), (n) => n === 0)
      const told = (yield* a.run(inboxOf(onA.sessionId))).filter((row) => row.content.includes("FROM-OTHER"))
      assert.lengthOf(told, 1)
      assert.include(told[0]!.content, "was not delivered: it exited")
      assert.isFalse((yield* a.run(inboxOf(entryId))).some((row) => row.content.includes("FROM-OTHER")))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("goes back once to the session on B that sent it, after B connects again", () =>
    Effect.gen(function* () {
      const { net, a, b, onA, onB } = yield* linkedPair
      yield* sendFrom(b, onB.sessionId, onA, "FROM-B")
      yield* until(b.run(outboxCount), (n) => n === 0)
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      assert.strictEqual(yield* exitBeforeTaking(a, onA.sessionId, 1), "")
      net.route("b-host", b.layout.socket)
      yield* untilVirtual(b.run(inboxOf(onB.sessionId)), (rows) => rows.some((row) => row.content.includes("FROM-B")))
      yield* until(a.run(outboxCount), (n) => n === 0)
      const told = (yield* b.run(inboxOf(onB.sessionId))).filter((row) => row.content.includes("FROM-B"))
      assert.lengthOf(told, 1)
      assert.include(told[0]!.content, "was not delivered: it exited")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

describe("a Send retried with the same request across environments", () => {
  it.effect("reaches A once, to the creator and past an ended session, also after the ack", () =>
    Effect.gen(function* () {
      const { a, b, entryId, asEntry } = yield* twoMachines()
      yield* (yield* a.run(FakeRuntime)).seedAgent("main-pane")

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", environmentId: b.id, prompt: "ask me", callerEnv: {} },
        }),
      )

      const middle = ran.sessionId
      const child = "ses_cccccccccccccccccccccccccc"
      yield* b.db.session.insertSession(peerRow(child, { name: "child" }), b.project, {
        parentSessionId: middle,
      })

      const asB =
        (sessionId: string) =>
        <A, E>(effect: Effect.Effect<A, E>) =>
          withHeaders(effect, sessionHeaders({ sessionId, projectId: b.project }))

      const sendTwice = (from: string, to: string, request: string, environmentId?: Environment.Id) =>
        Effect.gen(function* () {
          for (let attempt = 0; attempt < 2; attempt++)
            yield* asB(from)(
              b.raw["server.session"]["session.send"]({
                headers: { [ENVIRONMENT_ID_HEADER]: environmentId },
                params: { sessionId: to },
                payload: { text: request, requestId: request },
              }),
            )
        })

      const arrived = (count: number) =>
        Effect.gen(function* () {
          yield* until(a.run(inboxCount(entryId)), (n) => n === count)
          yield* until(b.run(outboxCount), (n) => n === 0)
          assert.strictEqual(yield* a.run(inboxCount(entryId)), count)
        }).pipe(
          Effect.catchTag("GaveUp", () =>
            Effect.gen(function* () {
              const dump = Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.all({
                  inbox: sql`SELECT recipient_session_id AS r, id, sender_type AS s, sender_session_id AS f, status, text FROM inbox`,
                  outbox: sql`SELECT environment_id AS e, session_id AS s, recipient_session_id AS r, type, acked_at, text FROM outbox`,
                  events: sql`SELECT position AS p, type, data FROM event ORDER BY position DESC LIMIT 40`,
                }),
              )

              const seen = { count, entryId, middle, a: yield* a.run(dump), b: yield* b.run(dump) }

              return assert.fail(JSON.stringify(seen, null, 1))
            }),
          ),
        )

      const toCreator = "opaque:request"
      yield* sendTwice(middle, entryId, toCreator, a.id)
      yield* arrived(1)
      assert.isTrue(
        yield* a.db.inbox.queuedFrom({ type: "session", environmentId: b.id, sessionId: middle }, toCreator),
      )
      yield* sendTwice(middle, entryId, toCreator, a.id)
      yield* arrived(1)

      yield* b.db.session.archive(middle)
      const pastEnded = newUuid()
      yield* sendTwice(child, middle, pastEnded)
      yield* arrived(2)
      yield* sendTwice(child, middle, pastEnded)
      yield* arrived(2)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "items queued while the remote was away are all sent once, in order, across many outbox pages, after it connects",
    () =>
      Effect.gen(function* () {
        const b = yield* repoStack()
        const remote = Environment.Id.make(newUuid())
        const recipients = Array.from({ length: 2500 }, () => newSessionId())
        yield* b.as(remote, "p1")

        for (const recipient of recipients)
          yield* b.db.remote.sendToRemote(newSessionId(), remote, recipient, "x", newUuid())
        const reads: Array<string> = []

        const countReads: Statement.Transformer = (statement) => {
          const [text] = statement.compile()

          if (text.includes("FROM outbox o")) reads.push(text)

          return Effect.succeed(statement)
        }

        const sent = yield* b.db.remote
          .outbox(remote)
          .pipe(
            Stream.take(recipients.length),
            Stream.runCollect,
            Effect.provideService(Statement.CurrentTransformer, countReads),
          )

        assert.deepStrictEqual(
          sent.map((row) => row.recipientSessionId),
          recipients,
        )
        assert.strictEqual(new Set(sent.map((row) => row.itemId)).size, recipients.length)
        assert.isAbove(reads.length, 1)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
