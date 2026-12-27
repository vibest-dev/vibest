import { assert, describe, it } from "@effect/vitest"
import { entryOn, inboxOf, MB, peerRow, repoStack, ssh, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { newSessionId } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { DIRECTORY_HEADER, ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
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

  it.effect(
    "the user on A, in a project's folder, answers and dismisses the attention items of B and updates its issue by id",
    () =>
      Effect.gen(function* () {
        const { a, b } = yield* twoMachines()
        const { entryId: asker, asEntry } = yield* entryOn(b)
        const attention = a.raw["server.attention"]
        const onB = { ...cliHeaders(), [DIRECTORY_HEADER]: a.directory, [ENVIRONMENT_ID_HEADER]: b.id }

        const open = (summary: string) =>
          asEntry(b.raw["server.attention"]["attention.open"]({ headers: {}, payload: { summary } }))

        const answered = yield* open("a or b?")
        const dismissed = yield* open("look at this")

        const plain = yield* Effect.flip(
          withHeaders(
            attention["experimental.attention.ui"]({ headers: {}, params: { attentionId: answered.attentionId } }),
            onB,
          ),
        )

        assert.include(plain.message, "has no ui")

        for (const payload of [
          { attentionId: answered.attentionId, message: "take b" },
          { attentionId: dismissed.attentionId },
        ]) {
          const { data } = yield* withHeaders(attention["attention.resolve"]({ headers: {}, payload }), onB)
          assert.strictEqual(data[0]?.attentionId, payload.attentionId)
          assert.isNotNull(data[0]?.resolvedAt)
        }

        assert.isTrue((yield* b.run(inboxOf(asker))).some((row) => row.content.includes("take b")))

        const issue = yield* withHeaders(
          b.raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "Fix it" } }),
          cliHeaders(b.project),
        )

        const done = yield* withHeaders(
          a.raw["server.issue"]["issue.update"]({
            headers: {},
            params: { issueId: issue.issueId },
            payload: { status: "done" },
          }),
          onB,
        )

        assert.strictEqual(done.status, "done")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

const helperOnB = Effect.gen(function* () {
  const { net, a, b, asEntry } = yield* twoMachines()
  const c = yield* repoStack(net)
  yield* c.cli(c.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("b-host") } }))
  yield* until(
    c.cli(c.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
    (rows) => rows[0]?.status === "connected",
  )

  const { sessionId } = yield* asEntry(
    a.raw["server.session"]["session.run"]({
      payload: { agent: "general", environmentId: b.id, prompt: "do it", callerEnv: {}, runtime: "herdr" },
    }),
  )

  return { b, c, sessionId, session: c.raw["server.session"], onB: { [ENVIRONMENT_ID_HEADER]: b.id } }
})

describe("a third computer C, connected to B, where a session on A started a helper", () => {
  it.effect("the user on C sees the sessions of B that the user on B sees", () =>
    Effect.gen(function* () {
      const { b, c, session, sessionId, onB } = yield* helperOnB
      const now = yield* Clock.currentTimeMillis
      const localOnB = SessionId.make(newSessionId())
      yield* b.db.session.insertSession(
        peerRow(localOnB, { name: "local-on-b", createdAt: now + 1, lastActiveAt: now }),
        b.project,
        { cwd: b.directory },
      )

      for (const headers of [cliHeaders(), cliHeaders(b.project)]) {
        const list = (from: typeof session, extra = {}) =>
          withHeaders(from["session.list"]({ headers: {}, query: { stopped: true } }), { ...headers, ...extra }).pipe(
            Effect.map(({ data }) => data.map((row) => row.sessionId)),
          )

        const there = yield* list(b.raw["server.session"])
        assert.sameMembers(there, [sessionId, localOnB])
        assert.deepStrictEqual(yield* list(session, onB), there)
      }

      const issue = yield* withHeaders(
        b.raw["server.issue"]["issue.create"]({
          headers: {},
          payload: { title: "Fix it", sessions: [{ environmentId: b.id, sessionId }] },
        }),
        cliHeaders(b.project),
      )

      const detail = yield* withHeaders(
        c.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: issue.issueId } }),
        { ...cliHeaders(b.project), ...onB },
      )

      assert.deepStrictEqual(
        detail.sessions.map((row) => row.sessionId),
        [sessionId],
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("the user on C reads, messages, stops and archives the helper; a session on C cannot reach it", () =>
    Effect.gen(function* () {
      const { b, c, session, sessionId, onB } = yield* helperOnB
      const { entryId } = yield* entryOn(c)
      const params = { sessionId }
      const asUser = { ...cliHeaders(), ...onB }
      const asSession = { ...sessionHeaders({ sessionId: entryId, projectId: c.project }), ...onB }

      for (const call of [
        session["session.get"]({ params }),
        session["session.send"]({ headers: {}, params, payload: { text: "nope" } }),
        session["session.read"]({ params, query: {} }),
        session["session.interrupt"]({ params }),
        session["session.stop"]({ params }),
        session["session.archive"]({ params, payload: {} }),
      ] as ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>>)
        assert.strictEqual((yield* Effect.flip(withHeaders(call, asSession)))._tag, "SessionNotFound")

      const listed = yield* withHeaders(session["session.list"]({ headers: {}, query: { stopped: true } }), asSession)
      assert.deepStrictEqual(listed.data, [])

      const got = yield* withHeaders(session["session.get"]({ params }), asUser)
      assert.strictEqual(got.session.sessionId, sessionId)

      const asked = yield* withHeaders(session["experimental.session.permission.list"]({ params }), asUser)
      assert.deepStrictEqual(asked.data, [])

      yield* withHeaders(
        session["session.send"]({ headers: {}, params, payload: { text: "from the user on C" } }),
        asUser,
      )
      assert.isTrue((yield* b.run(inboxOf(sessionId))).some((row) => row.content.includes("from the user on C")))

      const stopped = yield* withHeaders(session["session.stop"]({ params }), asUser)
      assert.strictEqual(stopped.sessionId, sessionId)

      yield* withHeaders(session["session.archive"]({ params, payload: { yes: true } }), asUser)
      assert.isNotNull((yield* b.db.session.getSession(sessionId))?.endedAt)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
