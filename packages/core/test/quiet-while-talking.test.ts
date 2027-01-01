import { assert, describe, it } from "@effect/vitest"
import { Bus, InboxDue } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { BOT_RUNTIME } from "@vibest/core/database/rows"
import { PlatformNode } from "@vibest/core/effect/platform"
import { databaseWithBusAndSql, session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY, GROK, harnessesLayer, PULLING_CLAUDE } from "@vibest/core/fakes/harnesses"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import type { HarnessDefinition } from "@vibest/core/plugin/domains"
import { ProjectStore } from "@vibest/core/project/store"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { ROOT_FIRST_INPUT } from "@vibest/core/session/system-prompt"
import { Attention } from "@vibest/schema/attention"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Effect, Layer, PubSub } from "effect"
import { TestClock } from "effect/testing"

const LEAD = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const ASKED = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
const OTHER = Session.Id.make("ses_cccccccccccc0000000000000C")
const NEW = Session.Id.make("ses_dddddddddddd0000000000000D")

const AWAY = Environment.Id.make("11111111-1111-4111-8111-111111111111")

const from = (sessionId: Session.Id, environmentId = testIdentity.id) =>
  ({ type: "session", sessionId, environmentId }) as const

const VIBEST = { type: "vibest" } as const
const PLUGIN = { type: "plugin", plugin: "watcher" } as const

const setup = (lead: Parameters<typeof session>[1] = {}) =>
  Effect.gen(function* () {
    const inbox = yield* InboxStore.Service
    const sessions = yield* SessionStore.Service
    const project = yield* projectOf("r")
    yield* sessions.insertSession(session(LEAD, lead), project)

    for (const id of [ASKED, OTHER]) yield* sessions.insertSession(session(id), project, { parentSessionId: LEAD })

    const types = (id: Session.Id, text: string | undefined, meanwhile: Effect.Effect<unknown> = Effect.void) =>
      Effect.gen(function* () {
        const execution = yield* sessions.startObserved(id, text, yield* Clock.currentTimeMillis)
        yield* meanwhile
        yield* sessions.closeExecution(id, execution!, "completed")
      })

    const takes = (id: Session.Id) =>
      Effect.gen(function* () {
        const batch = yield* inbox.takeInbox(id, undefined)

        if (batch === undefined) return "nothing"

        const execution = yield* sessions.acceptClaim(
          id,
          batch.rows.map((row) => row.id),
        )

        yield* sessions.closeExecution(id, execution!, "completed")

        return [...batch.rows.map(({ text }) => unwrapped(text)), batch.remaining]
      })

    return {
      inbox,
      sessions,
      project,
      types,
      takes,
      send: (sender: Parameters<typeof inbox.sendOnce>[2], text: string, to: Session.Id = LEAD) =>
        inbox.sendOnce(to, text, sender),
    }
  })

const run = <A, E>(
  program: Effect.Effect<A, E, ProjectStore.Service | SessionStore.Service | InboxStore.Service | Bus.Service>,
) => program.pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly)))

const withHarnesses = (harnesses: ReadonlyArray<HarnessDefinition>) =>
  LayerNode.compile(LayerNode.group([ProjectStore.node, SessionStore.node, InboxStore.node, Bus.node]), {
    replacements: [
      Config.node.replace(Config.testLayer()),
      Identity.node.replace(testIdentityLayer),
      PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
      PlatformNode.secureRandom.replace(fakeRandom),
      Harnesses.node.replace(harnessesLayer(harnesses)),
    ],
  })

describe("while the person talks with a main agent", () => {
  it.effect("messages of agents, plugins and Vibest wait until the person has been quiet for five minutes", () =>
    run(
      Effect.gen(function* () {
        const { types, takes, send } = yield* setup()
        yield* send(from(OTHER), "before the talk")
        assert.deepStrictEqual(yield* takes(LEAD), ["before the talk", 0])

        yield* types(LEAD, "hello")
        yield* send(from(OTHER), "done")
        yield* send(PLUGIN, "a reminder")
        yield* send(VIBEST, "an agent stopped")
        assert.strictEqual(yield* takes(LEAD), "nothing")
        yield* TestClock.adjust("4 minutes")
        assert.strictEqual(yield* takes(LEAD), "nothing")
        yield* TestClock.adjust("2 minutes")
        assert.deepStrictEqual(yield* takes(LEAD), ["done", "a reminder", "an agent stopped", 0])
      }),
    ),
  )

  it.effect("no message waits longer than five minutes, and the next ones come with it", () =>
    run(
      Effect.gen(function* () {
        const { types, takes, send } = yield* setup()
        yield* types(LEAD, "hello")
        yield* send(from(OTHER), "first")
        yield* TestClock.adjust("3 minutes")
        yield* types(LEAD, "and another thing")
        yield* send(from(OTHER), "second")
        assert.strictEqual(yield* takes(LEAD), "nothing")
        yield* TestClock.adjust("150 seconds")
        assert.deepStrictEqual(yield* takes(LEAD), ["first", "second", 0])
        yield* send(from(OTHER), "third")
        assert.strictEqual(yield* takes(LEAD), "nothing")
      }),
    ),
  )

  it.effect("the person's own message, a steer and an answer do not wait", () =>
    run(
      Effect.gen(function* () {
        const { inbox, sessions, project, types, takes, send } = yield* setup()

        const starts = sessions.insertSession(session(NEW), project, { parentSessionId: LEAD, task: "build it" })
        const asks = send(from(LEAD), "how far?", ASKED)

        yield* types(LEAD, "how far is it?", Effect.orDie(Effect.andThen(asks, starts)))
        yield* send(from(OTHER), "a report")
        yield* send(from(LEAD), "the main agent's own reminder")
        yield* send(from(ASKED), "half done")
        yield* send(from(NEW), "built")
        assert.deepStrictEqual(yield* takes(LEAD), ["half done", "built", 2])
        yield* inbox.sendOnce(LEAD, "stop that", from(OTHER), undefined, "steer")
        assert.deepStrictEqual(yield* takes(LEAD), ["stop that", 2])
        yield* TestClock.adjust("1 second")
        yield* send({ type: "user" }, "thanks")
        assert.deepStrictEqual(yield* takes(LEAD), ["thanks", 2])
        yield* send(from(ASKED), "one more word")
        assert.strictEqual(yield* takes(LEAD), "nothing")
      }),
    ),
  )

  it.effect("an agent started on another computer in that turn answers at once, an older one waits", () =>
    run(
      Effect.gen(function* () {
        const { sessions, types, takes, send } = yield* setup()

        const links = (id: Session.Id) =>
          sessions.linkSessions(
            [
              {
                from: { environmentId: testIdentity.id, sessionId: LEAD },
                to: { environmentId: AWAY, sessionId: id },
              },
            ],
            from(LEAD),
          )

        yield* types(LEAD, "start one over there", links(OTHER))
        yield* TestClock.adjust("1 second")
        yield* types(LEAD, "and another one", links(NEW))
        yield* send(from(OTHER, AWAY), "a report")
        yield* send(from(NEW, AWAY), "built")
        assert.deepStrictEqual(yield* takes(LEAD), ["built", 1])
        assert.strictEqual(yield* takes(LEAD), "nothing")
      }),
    ),
  )

  it.effect("an answer in Attention does not wait, and nothing waits because of it", () =>
    run(
      Effect.gen(function* () {
        const { inbox, takes, send } = yield* setup()
        const item = { attentionId: Attention.ID.make("att_eeeeeeeeeeee0000000000000E"), summary: "Which name?" }
        yield* inbox.sendOnce(LEAD, "The short one", { type: "user" }, undefined, undefined, item)
        yield* send(from(OTHER), "a report")
        assert.deepStrictEqual(yield* takes(LEAD), [`Re: ${item.attentionId} "Which name?"\nThe short one`, 1])
        assert.deepStrictEqual(yield* takes(LEAD), ["a report", 0])
      }),
    ),
  )

  it.effect("an automation the person made does not wait, and nothing waits because of it", () =>
    run(
      Effect.gen(function* () {
        const { inbox, takes, send } = yield* setup()
        yield* inbox.sendOnce(LEAD, "check the queue", { type: "user" }, "aut:auto_1:1")
        yield* send(from(OTHER), "a report")
        assert.deepStrictEqual(yield* takes(LEAD), ["check the queue", 1])
        assert.deepStrictEqual(yield* takes(LEAD), ["a report", 0])

        yield* inbox.sendOnce(LEAD, "gate tripped", { type: "user" }, "aut:auto_1:2:send")
        assert.deepStrictEqual(yield* takes(LEAD), ["gate tripped", 0])
        yield* send(from(OTHER), "another report")
        assert.deepStrictEqual(yield* takes(LEAD), ["another report", 0])

        yield* send({ type: "user" }, "hello")
        assert.deepStrictEqual(yield* takes(LEAD), ["hello", 0])
        yield* send(from(OTHER), "after chat")
        assert.strictEqual(yield* takes(LEAD), "nothing")

        yield* TestClock.adjust("6 minutes")
        assert.deepStrictEqual(yield* takes(LEAD), ["after chat", 0])
        yield* inbox.sendOnce(LEAD, "scheduled check", { type: "user" }, "aut:auto_1:3")
        assert.deepStrictEqual(yield* takes(LEAD), ["scheduled check", 0])
        yield* send(from(OTHER), "not held")
        assert.deepStrictEqual(yield* takes(LEAD), ["not held", 0])

        yield* inbox.sendOnce(LEAD, "back again", { type: "user" }, "req-1")
        assert.deepStrictEqual(yield* takes(LEAD), ["back again", 0])
        yield* send(from(OTHER), "held again")
        assert.strictEqual(yield* takes(LEAD), "nothing")
      }),
    ),
  )

  it.effect("a subagent and a bot get their messages at once", () =>
    run(
      Effect.gen(function* () {
        const { types, takes, send } = yield* setup({ runtime: BOT_RUNTIME })

        for (const id of [LEAD, OTHER]) {
          yield* types(id, "hello")
          yield* send(from(ASKED), "a report", id)
          assert.deepStrictEqual(yield* takes(id), ["a report", 0])
        }
      }),
    ),
  )

  it.effect("a main agent that has to be started gets its messages at once", () =>
    run(
      Effect.gen(function* () {
        const { inbox, sessions, types, send } = yield* setup()
        yield* types(LEAD, "hello")
        yield* send(from(OTHER), "a report")
        assert.deepStrictEqual(yield* inbox.nextPending(LEAD), { rows: [], remaining: 1 })
        yield* sessions.stopProcess(LEAD, { type: "user" })
        assert.lengthOf((yield* inbox.nextPending(LEAD)).rows, 1)
      }),
    ),
  )

  it.effect("the end of the wait is told once, when the oldest message is due", () =>
    run(
      Effect.gen(function* () {
        const { types, takes, send } = yield* setup()
        const due = yield* (yield* Bus.Service).subscribe([InboxDue])
        yield* types(LEAD, "hello")
        yield* send(from(OTHER), "done")
        yield* send(from(OTHER), "done again")
        yield* takes(LEAD)
        yield* takes(LEAD)
        yield* TestClock.adjust("6 minutes")
        assert.strictEqual((yield* PubSub.take(due)).data.sessionId, LEAD)
        assert.isEmpty(yield* PubSub.takeUpTo(due, 1))
      }).pipe(Effect.scoped),
    ),
  )

  it.effect("a pulling harness with promptStartsTurn starting its own turn does not hold other agents' messages", () =>
    Effect.gen(function* () {
      const { sessions, takes, send } = yield* setup({ harnessId: PULLING_CLAUDE.id })
      const own = yield* sessions.startOwnTurn(LEAD, yield* Clock.currentTimeMillis)
      yield* sessions.closeExecution(LEAD, own!, "completed")
      yield* send(from(OTHER), "a report")
      assert.deepStrictEqual(yield* takes(LEAD), ["a report", 0])
    }).pipe(Effect.provide(withHarnesses([AGY, { ...PULLING_CLAUDE, promptStartsTurn: true }]))),
  )
})

describe("a program Vibest types into", () => {
  it.effect("Antigravity reports a turn without its words: the person's when no message belongs to it", () =>
    run(
      Effect.gen(function* () {
        const { inbox, types, send } = yield* setup({ harnessId: AGY.id })
        yield* types(LEAD, undefined)
        yield* send(from(OTHER), "a report")
        assert.lengthOf((yield* inbox.nextPending(LEAD)).rows, 0)
      }),
    ),
  )

  it.effect("Antigravity's built-in opening is not the person's word", () =>
    run(
      Effect.gen(function* () {
        const { takes, send } = yield* setup({ harnessId: AGY.id })
        yield* send({ type: "user" }, ROOT_FIRST_INPUT)
        assert.deepStrictEqual(yield* takes(LEAD), [ROOT_FIRST_INPUT, 0])
        yield* send(from(OTHER), "a report")
        assert.deepStrictEqual(yield* takes(LEAD), ["a report", 0])
      }),
    ),
  )

  it.effect("Grok Build reports what Vibest typed as a prompt too, which is not the person's", () =>
    run(
      Effect.gen(function* () {
        const { inbox, sessions, send } = yield* setup({ harnessId: GROK.id })
        const { row } = (yield* send(from(OTHER), "a report"))!
        const { execution } = yield* sessions.startExecution(LEAD, yield* Clock.currentTimeMillis)
        yield* inbox.claim(LEAD, [row!.id], execution)
        yield* sessions.startObserved(LEAD, row!.text, yield* Clock.currentTimeMillis)
        yield* sessions.closeExecution(LEAD, execution, "completed")
        yield* send(from(OTHER), "another report")
        assert.lengthOf((yield* inbox.nextPending(LEAD)).rows, 1)
      }),
    ),
  )
})
