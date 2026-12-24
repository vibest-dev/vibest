import { assert, describe, it } from "@effect/vitest"
import { inboxOf, peerRow, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { newSessionId, newUuid } from "@vibest/core/fakes/ids"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { Clock, Effect } from "effect"

describe("the user on A and sessions created on B", () => {
  it.effect(
    "the user on A can get, send, read, stop and archive a session created locally on B; an A session cannot see or reach it",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId } = yield* twoMachines()
        const localOnB = SessionId.make(newSessionId())
        const now = yield* Clock.currentTimeMillis
        yield* (yield* b.run(FakeRuntime)).seedAgent("b-local-pane")
        yield* b.db.session.insertSession(
          peerRow(localOnB, { name: "local-on-b", createdAt: now, lastActiveAt: now }),
          b.project,
          { cwd: b.directory },
        )
        yield* b.db.session.startProcess(localOnB, {
          harness: "pi",
          runtime: "herdr",
          terminal: { id: "b-local-pane" },
        })
        const onB = { [ENVIRONMENT_ID_HEADER]: b.id }
        const params = { sessionId: localOnB }
        const asSession = { ...sessionHeaders({ sessionId: entryId, projectId: a.project }), ...onB }
        const asUser = { ...cliHeaders(), ...onB }

        for (const call of [
          a.raw["server.session"]["session.get"]({ params }),
          a.raw["server.session"]["session.send"]({ headers: {}, params, payload: { text: "nope" } }),
          a.raw["server.session"]["session.read"]({ params, query: {} }),
          a.raw["server.session"]["session.interrupt"]({ params }),
          a.raw["server.session"]["session.stop"]({ params }),
          a.raw["server.session"]["session.archive"]({ params, payload: {} }),
        ] as ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>>)
          assert.strictEqual((yield* Effect.flip(withHeaders(call, asSession)))._tag, "SessionNotFound")

        const got = yield* withHeaders(a.raw["server.session"]["session.get"]({ params }), asUser)
        assert.strictEqual(got.session.sessionId, localOnB)
        assert.strictEqual(got.session.environmentId, b.id)

        const sent = yield* withHeaders(
          a.raw["server.session"]["session.send"]({ headers: {}, params, payload: { text: "from user on A" } }),
          asUser,
        )

        assert.strictEqual(sent.sessionId, localOnB)
        assert.isTrue((yield* b.run(inboxOf(localOnB))).some((row) => row.content.includes("from user on A")))

        const screen = yield* withHeaders(a.raw["server.session"]["session.read"]({ params, query: {} }), asUser)

        assert.isString(screen.text)

        const stopped = yield* withHeaders(a.raw["server.session"]["session.stop"]({ params }), asUser)
        assert.strictEqual(stopped.sessionId, localOnB)

        const archived = yield* withHeaders(a.raw["server.session"]["session.archive"]({ params, payload: {} }), asUser)

        assert.strictEqual(archived.sessionId, localOnB)
        assert.isNotNull((yield* b.db.session.getSession(localOnB))?.endedAt)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("the user on A cannot reach or list a session another environment started on B", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const otherPeers = SessionId.make(newSessionId())
      const now = yield* Clock.currentTimeMillis
      yield* b.db.session.insertSession(
        peerRow(otherPeers, { name: "from-another-a", createdAt: now, lastActiveAt: now }),
        b.project,
        { origin: { environmentId: Environment.Id.make(newUuid()), projectId: b.project } },
      )
      const params = { sessionId: otherPeers }
      const asUser = { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }

      for (const call of [
        a.raw["server.session"]["session.get"]({ params }),
        a.raw["server.session"]["session.send"]({ headers: {}, params, payload: { text: "nope" } }),
        a.raw["server.session"]["session.read"]({ params, query: {} }),
        a.raw["server.session"]["session.stop"]({ params }),
        a.raw["server.session"]["session.archive"]({ params, payload: {} }),
      ] as ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>>)
        assert.strictEqual((yield* Effect.flip(withHeaders(call, asUser)))._tag, "SessionNotFound")

      assert.isNull((yield* b.db.session.getSession(otherPeers))?.endedAt ?? null)

      const localOnB = SessionId.make(newSessionId())
      yield* b.db.session.insertSession(
        peerRow(localOnB, { name: "local-on-b", createdAt: now, lastActiveAt: now }),
        b.project,
        { cwd: b.directory },
      )

      const listed = yield* withHeaders(
        a.raw["server.session"]["session.list"]({ headers: {}, query: { allProjects: true, stopped: true } }),
        asUser,
      )

      const ids = listed.data.map((row) => row.sessionId)

      assert.include(ids, localOnB)
      assert.notInclude(ids, otherPeers)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("the user on A cannot read or go back over the turns of a session another environment started on B", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const otherPeers = SessionId.make(newSessionId())
      const now = yield* Clock.currentTimeMillis
      yield* b.db.session.insertSession(
        peerRow(otherPeers, { name: "from-another-a", createdAt: now, lastActiveAt: now }),
        b.project,
        { origin: { environmentId: Environment.Id.make(newUuid()), projectId: b.project } },
      )
      const params = { sessionId: otherPeers }
      const asUser = { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }

      for (const call of [
        a.raw["server.session"]["experimental.session.turns"]({ params, query: {} }),
        a.raw["server.session"]["experimental.session.turnDiff"]({ params: { ...params, executionId: 1 } }),
        a.raw["server.session"]["experimental.session.turnRestore"]({ params, payload: {} }),
      ] as ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>>)
        assert.strictEqual((yield* Effect.flip(withHeaders(call, asUser)))._tag, "SessionNotFound")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("the user on A cannot follow or lead the chat of a session another environment started on B", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const sessionId = SessionId.make(newSessionId())
      const now = yield* Clock.currentTimeMillis
      yield* b.db.session.insertSession(
        peerRow(sessionId, { name: "from-another-a", createdAt: now, lastActiveAt: now }),
        b.project,
        { origin: { environmentId: Environment.Id.make(newUuid()), projectId: b.project } },
      )
      const params = { sessionId }
      const session = a.raw["server.session"]
      const asUser = { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }

      for (const call of [
        session["experimental.session.transcript"]({ params, query: {} }),
        session["experimental.session.live"]({ params }),
        session["experimental.session.queue"]({ params }),
        session["experimental.session.takeBack"]({ params: { sessionId, messageId: 1 } }),
        session["experimental.session.requests"]({ params }),
        session["experimental.session.answer"]({
          params: { sessionId, requestId: "req_1" },
          payload: { type: "option", optionId: "allow" },
        }),
        session["experimental.session.chat"]({ params }),
        session["experimental.session.control"]({ params, payload: { type: "effort", effort: "low" } }),
      ] as ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>>)
        assert.strictEqual((yield* Effect.flip(withHeaders(call, asUser)))._tag, "SessionNotFound")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "the user on A in a project lists only the sessions that project started on B, and still gets a B-local session by id",
    () =>
      Effect.gen(function* () {
        const { a, b } = yield* twoMachines()
        const now = yield* Clock.currentTimeMillis
        const own = SessionId.make(newSessionId())
        const localOnB = SessionId.make(newSessionId())
        yield* b.db.session.insertSession(
          peerRow(own, { name: "from-this-project", createdAt: now, lastActiveAt: now }),
          b.project,
          { origin: { environmentId: a.id, projectId: a.project } },
        )
        yield* b.db.session.insertSession(
          peerRow(localOnB, { name: "local-on-b", createdAt: now, lastActiveAt: now }),
          b.project,
          { cwd: b.directory },
        )
        const inProject = { ...cliHeaders(a.project), [ENVIRONMENT_ID_HEADER]: b.id }

        const listed = yield* withHeaders(
          a.raw["server.session"]["session.list"]({ headers: {}, query: { stopped: true } }),
          inProject,
        )

        assert.deepStrictEqual(
          listed.data.map((row) => row.sessionId),
          [own],
        )

        const got = yield* withHeaders(
          a.raw["server.session"]["session.get"]({ params: { sessionId: localOnB } }),
          inProject,
        )

        assert.strictEqual(got.session.sessionId, localOnB)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
