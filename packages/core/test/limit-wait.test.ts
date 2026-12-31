import { assert, describe, it } from "@effect/vitest"
import { Bus, InboxDue } from "@vibest/core/bus"
import { limitFailure } from "@vibest/core/database/rows"
import { databaseWithBusAndSql, session, testIdentity } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { Clock, Effect, PubSub } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const ROOT = Session.Id.make("ses_00000000000000000000000000")
const AGENT = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const OTHER = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const from = (sessionId: Session.Id) => ({ type: "session", sessionId, environmentId: testIdentity.id }) as const

const run = <A, E>(
  program: Effect.Effect<
    A,
    E,
    ProjectStore.Service | SessionStore.Service | InboxStore.Service | Bus.Service | SqlClient.SqlClient
  >,
) => program.pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly)))

const setup = Effect.gen(function* () {
  const inbox = yield* InboxStore.Service
  const sessions = yield* SessionStore.Service
  const sql = yield* SqlClient.SqlClient
  const project = yield* projectOf("/r")
  yield* sessions.insertSession(session(ROOT), project)
  yield* sessions.insertSession(session(AGENT), project, { parentSessionId: ROOT })
  yield* sessions.insertSession(session(OTHER), project, { parentSessionId: ROOT })

  const failAtLimit = (resetAt: number | undefined, deliverRow?: number) =>
    Effect.gen(function* () {
      const { execution } = yield* sessions.startExecution(AGENT, yield* Clock.currentTimeMillis)

      if (deliverRow !== undefined) yield* inbox.claim(AGENT, [deliverRow], execution)
      yield* sessions.acceptExecution(AGENT, execution)
      yield* sessions.closeExecution(AGENT, execution, "failed", { failure: limitFailure("rate_limit", resetAt) })

      return execution
    })

  const noticesBeforeReplying = sql<{ recipient: string; text: string }>`SELECT recipient_session_id AS recipient, text
    FROM inbox WHERE sender_type = 'vibest' AND instr(text, 'before replying') > 0`.pipe(Effect.orDie)

  const send = (
    sender: Parameters<typeof inbox.sendOnce>[2],
    text: string,
    delivery?: Parameters<typeof inbox.sendOnce>[4],
  ) => inbox.sendOnce(AGENT, text, sender, undefined, delivery)

  return { inbox, sessions, failAtLimit, noticesBeforeReplying, send }
})

describe("while waiting for a usage limit reset", () => {
  it.effect("all message kinds wait until a minute after the reset, then InboxDue wakes them if nothing else did", () =>
    run(
      Effect.gen(function* () {
        const { inbox, failAtLimit, send } = yield* setup
        const due = yield* (yield* Bus.Service).subscribe([InboxDue])
        yield* failAtLimit(10 * MINUTE)

        yield* send(from(OTHER), "from agent")
        yield* send({ type: "plugin", plugin: "watcher" }, "from plugin")
        yield* send({ type: "vibest" }, "from vibest")
        yield* send(from(OTHER), "urgent", "steer")
        yield* send({ type: "user" }, "from user")

        assert.isUndefined(yield* inbox.takeInbox(AGENT, undefined))
        assert.isFalse(yield* inbox.inboxReady(AGENT, undefined))
        assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

        yield* TestClock.adjust("10 minutes")
        assert.isUndefined(yield* inbox.takeInbox(AGENT, undefined))
        assert.isEmpty(yield* PubSub.takeUpTo(due, 1))

        yield* TestClock.adjust("1 minute")
        assert.isEmpty(yield* PubSub.takeUpTo(due, 1))
        assert.isTrue(yield* inbox.inboxReady(AGENT, undefined))
        assert.deepStrictEqual(
          (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
          ["urgent"],
        )

        yield* TestClock.adjust("10 seconds")
        assert.isEmpty(yield* PubSub.takeUpTo(due, 1))
      }).pipe(Effect.scoped),
    ),
  )

  it.effect(
    "a person's waiting message changed to a steer gets through before the reset; an agent's steer still waits",
    () =>
      run(
        Effect.gen(function* () {
          const { inbox, failAtLimit, send } = yield* setup
          yield* failAtLimit(10 * MINUTE)

          const fromAgent = (yield* send(from(OTHER), "from agent"))!.row!
          yield* send(from(OTHER), "agent steer", "steer")
          const ordinary = (yield* send({ type: "user" }, "ordinary user"))!.row!
          const sendNow = (yield* send({ type: "user" }, "bought credits"))!.row!

          assert.isUndefined(yield* inbox.takeInbox(AGENT, undefined))
          assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

          assert.isTrue(yield* inbox.changeDelivery(AGENT, fromAgent.id, "steer"))
          assert.isFalse(yield* inbox.inboxReady(AGENT, undefined))
          assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

          assert.isTrue(yield* inbox.changeDelivery(AGENT, sendNow.id, "steer"))
          assert.isTrue(yield* inbox.inboxReady(AGENT, undefined))
          assert.deepStrictEqual(
            (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
            ["bought credits"],
          )
          const taken = yield* inbox.takeInbox(AGENT, undefined)
          assert.deepStrictEqual(
            taken?.rows.map(({ id, text }) => [id, unwrapped(text)]),
            [[sendNow.id, "bought credits"]],
          )
          assert.isUndefined(yield* inbox.takeInbox(AGENT, undefined))
          assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])
          assert.deepStrictEqual(
            (yield* inbox.pendingInbox(AGENT)).map(({ id }) => id),
            [fromAgent.id, fromAgent.id + 1, ordinary.id],
          )
        }),
      ),
  )

  it.effect("a waiting message wakes via InboxDue after the fallback grace when no continuation arrives", () =>
    run(
      Effect.gen(function* () {
        const { inbox, failAtLimit, send } = yield* setup
        const due = yield* (yield* Bus.Service).subscribe([InboxDue])
        yield* failAtLimit(10 * MINUTE)
        yield* send(from(OTHER), "still waiting")
        assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

        yield* TestClock.adjust("12 minutes")
        assert.strictEqual((yield* PubSub.take(due)).data.sessionId, AGENT)
        assert.deepStrictEqual(
          (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
          ["still waiting"],
        )
      }).pipe(Effect.scoped),
    ),
  )

  it.effect("a person's own turn or a handoff to another process releases waiting messages right away", () =>
    run(
      Effect.gen(function* () {
        const { inbox, sessions, failAtLimit, send } = yield* setup
        yield* failAtLimit(10 * MINUTE)
        yield* send(from(OTHER), "after person turn")
        assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

        const person = yield* sessions.startObserved(AGENT, "I will check", yield* Clock.currentTimeMillis)
        assert.isDefined(person)
        yield* sessions.closeExecution(AGENT, person!, "completed")
        assert.deepStrictEqual(
          (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
          ["after person turn"],
        )

        yield* failAtLimit(10 * MINUTE)
        assert.deepStrictEqual((yield* inbox.nextPending(AGENT)).rows, [])

        const candidate = yield* sessions.startCandidate(AGENT, { harness: "claude", runtime: "herdr" })
        yield* sessions.placeProcess(AGENT, { id: "new-pane" }, candidate)
        yield* sessions.switchCarrier(
          AGENT,
          { harness: "claude", runtime: "herdr", processId: candidate, actor: { type: "user" } },
          undefined,
          "handed off",
        )
        assert.deepStrictEqual(
          (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
          ["after person turn"],
        )
      }),
    ),
  )

  it.effect(
    "a limit with a near reset suppresses the failed-turn notice; an unknown or distant reset keeps today's behaviour",
    () =>
      run(
        Effect.gen(function* () {
          const { inbox, failAtLimit, noticesBeforeReplying, send } = yield* setup
          const near = (yield* send(from(AGENT), "self task"))!.row!
          yield* failAtLimit(10 * MINUTE, near.id)
          assert.deepStrictEqual(yield* noticesBeforeReplying, [])
          assert.deepStrictEqual(yield* inbox.pendingInbox(AGENT), [])

          const unknown = (yield* send(from(OTHER), "unknown reset task"))!.row!
          yield* failAtLimit(undefined, unknown.id)
          assert.lengthOf(yield* noticesBeforeReplying, 1)

          yield* send(from(OTHER), "not held after unknown")
          assert.deepStrictEqual(
            (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
            ["not held after unknown"],
          )

          const distant = (yield* send(from(OTHER), "distant reset task"))!.row!
          yield* failAtLimit(25 * HOUR, distant.id)
          assert.lengthOf(yield* noticesBeforeReplying, 2)
          assert.deepStrictEqual(
            (yield* inbox.nextPending(AGENT)).rows.map(({ text }) => unwrapped(text)),
            ["not held after unknown"],
          )
        }),
      ),
  )
})
