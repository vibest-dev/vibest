import { assert, describe, it } from "@effect/vitest"
import { Edges } from "@vibest/core/environment/edges"
import { Remote } from "@vibest/core/environment/remote"
import { Identity } from "@vibest/core/identity"
import { SessionStore } from "@vibest/core/session/store"
import { Environment, EnvironmentUnavailable } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Effect, Layer } from "effect"

const here = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const peer = Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")

const edges = (written: Array<ReadonlyArray<Session.Edge>>) =>
  Edges.layer.pipe(
    Layer.provide([
      Layer.succeed(Identity.Service, Identity.Service.of({ id: here, name: "a" })),
      Layer.mock(SessionStore.Service, {
        environmentId: here,
        linkSessions: (batch) =>
          Effect.sync(() => {
            written.push(batch)

            return [...batch]
          }),
      }),
      Layer.mock(Remote.Service, {
        link: (environmentId: Environment.Id) =>
          Effect.fail(
            new EnvironmentUnavailable({
              environmentId,
              status: "unreachable",
              message: `${environmentId} is unreachable: ssh failed`,
            }),
          ),
      }),
    ]),
  )

const ref = (environmentId: Environment.Id, sessionId: string): Session.Ref => ({
  environmentId,
  sessionId: Session.Id.make(sessionId),
})

describe("Edges.apply with an unreachable peer", () => {
  it.effect(
    "a link committed here says it applied here but not on the peer, and that running it again completes it",
    () => {
      const written: Array<ReadonlyArray<Session.Edge>> = []

      return Effect.gen(function* () {
        const service = yield* Edges.Service

        const e = yield* Effect.flip(
          service.linkRun(
            ref(here, "ses_0123456789abABCDEFGHIJ0001"),
            { from: [], to: [ref(peer, "ses_0123456789abABCDEFGHIJ0002")], with: [] },
            { type: "vibest" },
          ),
        )

        assert.lengthOf(written, 1, "the local half is committed")
        assert.instanceOf(e, EnvironmentUnavailable)
        assert.strictEqual(
          e.message,
          `${peer} is unreachable: ssh failed; the link applied here but not on ${peer}: run it again once ${peer} is back, and it completes`,
        )
      }).pipe(Effect.provide(edges(written)))
    },
  )

  it.effect("a link with nothing to commit here keeps the peer's error as it is", () =>
    Effect.gen(function* () {
      const service = yield* Edges.Service
      const other = Environment.Id.make("cccccccc-cccc-4ccc-8ccc-cccccccccccc")

      const e = yield* Effect.flip(
        service.linkRun(
          ref(peer, "ses_0123456789abABCDEFGHIJ0002"),
          { from: [], to: [ref(other, "ses_0123456789abABCDEFGHIJ0003")], with: [] },
          { type: "vibest" },
        ),
      )

      assert.strictEqual(e.message, `${peer} is unreachable: ssh failed`)
    }).pipe(Effect.provide(edges([]))),
  )
})
