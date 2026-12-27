import { assert, describe, it } from "@effect/vitest"
import { inboxOf, peerRow, repoStack, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { withHeaders } from "@vibest/client/unix-http"
import { Inbound } from "@vibest/core/environment/inbound"
import { newSessionId, newUuid } from "@vibest/core/fakes/ids"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { Inbox } from "@vibest/core/inbox"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { EdgeMutual, type Session } from "@vibest/schema/session"
import { Deferred, Effect, Stream } from "effect"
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

const holding = (machine: Machine, sessionId: string, text: string) =>
  Effect.map(machine.run(inboxOf(sessionId)), (rows) => rows.filter((row) => row.content.includes(text)))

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

describe("messages waiting for another environment", () => {
  it.effect("are stored while an acknowledgement is under way, and acknowledged in groups of at most 50", () =>
    Effect.gen(function* () {
      const { net, a, b, onA, onB } = yield* linkedPair
      const inbound = yield* b.run(Inbound.Service)
      const groups: Array<ReadonlyArray<string>> = []
      const answer = yield* Deferred.make<void>()
      const { ack } = inbound

      Object.assign(inbound, {
        ack: (remote: string, ids: ReadonlyArray<string>) =>
          Effect.suspend(() => {
            groups.push(ids)

            return ack(remote, ids).pipe(Effect.tap(() => Deferred.await(answer)))
          }),
      })

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      const texts = Array.from({ length: 60 }, (_, i) => `WAITING-${i}.`)
      yield* Effect.forEach(texts, (text) => sendFrom(b, onB.sessionId, onA, text), { discard: true })
      net.route("b-host", b.layout.socket)

      const stored = yield* untilVirtual(holding(a, onA.sessionId, "WAITING-"), (rows) => rows.length === texts.length)

      assert.deepStrictEqual(
        stored.map((row) => /WAITING-\d+\./.exec(row.content)?.[0]),
        texts,
      )
      assert.lengthOf(groups, 1)
      yield* Deferred.succeed(answer, undefined)
      yield* until(b.run(outboxCount), (n) => n === 0)

      assert.strictEqual(new Set(groups.flat()).size, texts.length)
      assert.strictEqual(groups.flat().length, texts.length)
      assert.isAtMost(Math.max(...groups.map((group) => group.length)), 50)
      assert.isAtMost(groups.length, 3)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

describe("a message that another environment could not deliver", () => {
  it.effect("goes back once to the session on A that sent it; nothing goes to B when that notice fails too", () =>
    Effect.gen(function* () {
      const { a, b, entryId, onA, onB } = yield* linkedPair
      yield* sendFrom(a, onA.sessionId, onB, "FROM-OTHER")
      yield* sendFrom(a, entryId, onB, "FROM-CREATOR")
      const forCreator = yield* exitBeforeTaking(b, onB.sessionId, 2)
      assert.include(forCreator, "FROM-CREATOR")
      assert.notInclude(forCreator, "FROM-OTHER")
      yield* until(holding(a, onA.sessionId, "FROM-OTHER"), (rows) => rows.length > 0)
      yield* until(b.run(outboxCount), (n) => n === 0)
      const told = yield* holding(a, onA.sessionId, "FROM-OTHER")
      assert.deepStrictEqual(
        told.map((row) => row.senderType),
        ["vibest"],
      )
      assert.include(told[0]!.content, "was not delivered: it exited")
      assert.lengthOf(yield* holding(a, entryId, "FROM-OTHER"), 0)

      const onlyTheSend = yield* holding(b, onB.sessionId, "FROM-OTHER")
      assert.deepStrictEqual(
        onlyTheSend.map((row) => row.senderType),
        ["session"],
      )

      yield* exitBeforeTaking(a, onA.sessionId, 1)
      assert.strictEqual(yield* a.run(outboxCount), 0)
      assert.deepStrictEqual(yield* holding(b, onB.sessionId, "FROM-OTHER"), onlyTheSend)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "goes back once A connects again, also when its session on B was archived; that session's sends do not",
    () =>
      Effect.gen(function* () {
        const { net, a, b, onA, onB } = yield* linkedPair
        yield* sendFrom(a, onA.sessionId, onB, "FROM-OTHER")
        net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
        yield* net.cutAll("b-host")
        yield* sendFrom(b, onB.sessionId, onA, "CANCELLED")
        assert.strictEqual(yield* exitBeforeTaking(b, onB.sessionId, 1), "")
        yield* b.db.session.archive(onB.sessionId)
        net.route("b-host", b.layout.socket)
        yield* untilVirtual(holding(a, onA.sessionId, "FROM-OTHER"), (rows) => rows.length > 0)
        yield* until(b.db.remote.outboxOf(a.id), (rows) => rows.length === 0)
        assert.deepStrictEqual(
          (yield* holding(a, onA.sessionId, "FROM-OTHER")).map((row) => row.senderType),
          ["vibest"],
        )
        assert.lengthOf(yield* holding(a, onA.sessionId, "CANCELLED"), 0)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("goes to the creator on A when it failed there and B does not connect to A", () =>
    Effect.gen(function* () {
      const { a, b, entryId, onA, onB } = yield* linkedPair
      yield* sendFrom(b, onB.sessionId, onA, "FROM-B")
      assert.strictEqual(yield* exitBeforeTaking(a, onA.sessionId, 1), "")
      const told = yield* holding(a, entryId, "FROM-B")
      assert.lengthOf(told, 1)
      assert.include(told[0]!.content, "was not delivered: it exited")
      assert.lengthOf(yield* holding(b, onB.sessionId, "FROM-B"), 0)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

describe("a Send retried with the same request across environments", () => {
  it.effect("reaches A once, to the creator and past an ended session, also after the ack", () =>
    Effect.gen(function* () {
      const { a, b, entryId, asEntry } = yield* twoMachines()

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
        })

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
        const inbound = yield* b.run(Inbound.Service)
        const reads: Array<string> = []

        const countReads: Statement.Transformer = (statement) => {
          const [text] = statement.compile()

          if (text.includes("FROM outbox o")) reads.push(text)

          return Effect.succeed(statement)
        }

        const sent = yield* inbound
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
