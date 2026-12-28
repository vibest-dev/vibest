import { assert, describe, it } from "@effect/vitest"
import { GoOn } from "@vibest/core/automation"
import { AutomationService } from "@vibest/core/automation/service"
import { Config } from "@vibest/core/config"
import { Database } from "@vibest/core/database/database"
import { limitFailure } from "@vibest/core/database/rows"
import { PlatformNode } from "@vibest/core/effect/platform"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Queue } from "effect"
import { TestClock } from "effect/testing"

const ID = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const HOUR = 3_600_000

type Call = { readonly created: Parameters<AutomationService.Interface["create"]>[0] } | { readonly removed: string }

const fake = (calls: Queue.Queue<Call>) => {
  const saved = new Map<string, { status: string }>()
  let created = 0

  const pause = () => {
    for (const each of saved.values()) each.status = "paused"
  }

  const service = Layer.mock(AutomationService.Service, {
    list: (filter) =>
      Effect.sync(
        () =>
          [...saved.values()].filter((each) => filter?.status === undefined || each.status === filter.status) as never,
      ),
    create: (input) =>
      Effect.suspend(() => {
        const info = {
          ...input,
          automationId: `aut_${++created}`,
          status: "active",
          nextDueAt: Date.parse((input.trigger as { at: string }).at),
        }

        saved.set(info.automationId, info)

        return Queue.offer(calls, { created: input }).pipe(Effect.as(info as never))
      }),
    remove: (id) =>
      Effect.suspend(() => {
        saved.delete(id)

        return Effect.asVoid(Queue.offer(calls, { removed: id }))
      }),
  })

  return { service, pause }
}

const layer = (calls: Queue.Queue<Call>, service: ReturnType<typeof fake>["service"]) =>
  LayerNode.compile(LayerNode.group([GoOn.node, ProjectStore.node, SessionStore.node, Database.node]), {
    replacements: [
      AutomationService.node.replace(service),
      Config.node.replace(Config.testLayer()),
      Identity.node.replace(testIdentityLayer),
      PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
      PlatformNode.secureRandom.replace(fakeRandom),
    ],
  })

describe("go on after a usage limit", () => {
  it.effect("plans a reset within a day, and drops the plan when the session starts again", () =>
    Effect.gen(function* () {
      const calls = yield* Queue.unbounded<Call>()
      const { service, pause } = fake(calls)

      yield* Effect.gen(function* () {
        const sessions = yield* SessionStore.Service
        yield* sessions.insertSession(session(ID), yield* projectOf("/r"))

        const start = Effect.gen(function* () {
          const { execution } = yield* sessions.startExecution(ID, 0)
          yield* sessions.acceptExecution(ID, execution)

          return execution
        })

        const hitLimit = (resetAt: number | undefined) =>
          Effect.gen(function* () {
            const execution = yield* start
            yield* sessions.closeExecution(ID, execution, "failed", {
              failure: limitFailure("rate_limit", resetAt),
            })
          })

        yield* hitLimit(undefined)
        yield* hitLimit(25 * HOUR)
        yield* hitLimit(2 * HOUR)
        const planned = yield* Queue.take(calls)
        assert.deepStrictEqual("created" in planned && [planned.created.actor, planned.created.trigger], [
          { type: "session", environmentId: testIdentity.id, sessionId: ID },
          { type: "at", at: new Date(2 * HOUR + 60_000).toISOString() },
        ])

        yield* start
        assert.deepStrictEqual(yield* Queue.take(calls), { removed: "aut_1" })

        yield* hitLimit(2 * HOUR)
        yield* Queue.take(calls)
        pause()
        yield* TestClock.adjust("3 hours")
        yield* hitLimit(5 * HOUR)
        const next = yield* Queue.take(calls)
        assert.strictEqual("created" in next && next.created.trigger.type, "at")
      }).pipe(Effect.provide(layer(calls, service)))
    }),
  )
})
