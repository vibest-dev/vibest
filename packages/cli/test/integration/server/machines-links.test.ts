import { assert, describe, it } from "@effect/vitest"
import {
  inboxOf,
  machineName,
  MC,
  outboxRows,
  peerRow,
  repoStack,
  twoMachines,
  ssh,
} from "@vibest/cli/fakes/machines-fakes"
import { type TestOptions } from "@vibest/cli/fakes/session"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus, SessionChanged } from "@vibest/core/bus"
import { newSessionId } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { RemoteStore } from "@vibest/core/remote/store"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { EdgeDirected, EdgeMutual, Session } from "@vibest/schema/session"
import { Effect, Predicate, Stream } from "effect"

import { httpRequest } from "./http-fixture.ts"

const asSession =
  (sessionId: string, projectId: string) =>
  <A, E>(effect: Effect.Effect<A, E>) =>
    withHeaders(effect, sessionHeaders({ sessionId, projectId }))

const threeMachinesLinked = (
  options: { readonly a?: TestOptions; readonly b?: TestOptions; readonly c?: TestOptions } = {},
) =>
  Effect.gen(function* () {
    const { net, a, b, entryId, asEntry } = yield* twoMachines(options)
    const c = yield* repoStack(net, options.c)
    net.route("c-host", c.layout.socket)
    yield* a.cli(a.raw["server.environment"]["environment.add"]({ payload: { name: MC, target: ssh("c-host") } }))
    yield* until(
      a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
      (rows) => rows.every((r) => r.status === "connected"),
    )

    const onMb = yield* asEntry(
      a.raw["server.session"]["session.run"]({
        payload: { agent: "general", environmentId: b.id, prompt: "on b", callerEnv: {} },
      }),
    )

    const onMc = yield* asEntry(
      a.raw["server.session"]["session.run"]({
        payload: { agent: "general", environmentId: c.id, prompt: "on c", callerEnv: {} },
      }),
    )

    const rbId = onMb.sessionId
    const rcId = onMc.sessionId

    yield* asEntry(
      a.raw["server.session"]["session.link"]({
        headers: {},
        payload: {
          spec: EdgeDirected.make({
            from: [{ sessionId: rbId, environmentId: b.id }],
            to: [{ sessionId: rcId, environmentId: c.id }],
          }),
        },
      }),
    )

    return { net, a, b, c, rbId, rcId, asEntry, entryId }
  })

describe("cross-environment directed session graph", () => {
  it.effect(
    "Session.Link/Unlink across local<->remote enforces directed sends and updates Session.Info.to on the event stream",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId, asEntry } = yield* twoMachines()

        const local = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", prompt: "local worker", callerEnv: {} },
          }),
        )

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: b.id, prompt: "remote worker", callerEnv: {} },
          }),
        )

        const remoteId = remote.sessionId
        const remoteRef = { sessionId: remoteId, environmentId: b.id }
        const localRef = { environmentId: a.id, sessionId: local.sessionId }
        const asLocal = asSession(local.sessionId, a.project)
        const asRemote = asSession(remoteId, b.project)

        for (const [owner, id] of [
          [a, local.sessionId],
          [b, remoteId],
        ] as const) {
          yield* owner.db.session.placeProcess(id, { id: "worker" })
          const { execution } = yield* owner.db.session.startExecution(id, 1)
          yield* owner.db.session.acceptExecution(id, execution)
        }

        const blockedForward = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              headers: { [ENVIRONMENT_ID_HEADER]: b.id },
              params: { sessionId: remoteId },
              payload: { text: "blocked" },
            }),
          ),
        )

        assert.strictEqual(blockedForward._tag, "SessionNotFound", "B has no link from it, so B does not show it")

        const blockedBack = yield* Effect.flip(
          asRemote(
            b.raw["server.session"]["session.send"]({
              headers: { [ENVIRONMENT_ID_HEADER]: a.id },
              params: { sessionId: local.sessionId },
              payload: { text: "blocked back" },
            }),
          ),
        )

        assert.strictEqual(blockedBack._tag, "SessionNotFound")

        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [localRef], to: [remoteRef] }) },
          }),
        )

        const notices = (owner: typeof a, id: string) =>
          Effect.map(owner.run(inboxOf(id)), (rows) =>
            rows.flatMap((row) => (row.senderType === "vibest" ? [row.content] : [])),
          )

        assert.deepStrictEqual(yield* notices(a, local.sessionId), [
          noticeEnvelope(`You can now message: ${remoteId} (on ${b.id})`),
        ])
        assert.isEmpty(yield* notices(b, remoteId))
        assert.isEmpty(yield* notices(a, entryId))

        yield* asLocal(
          a.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: b.id },
            params: { sessionId: remoteId },
            payload: { text: "local to remote" },
          }),
        )

        yield* until(b.run(inboxOf(remoteId)), (rows) => rows.some((r) => r.content.includes("local to remote")))

        const stillBlockedBack = yield* Effect.flip(
          asRemote(
            b.raw["server.session"]["session.send"]({
              headers: { [ENVIRONMENT_ID_HEADER]: a.id },
              params: { sessionId: local.sessionId },
              payload: { text: "still blocked" },
            }),
          ),
        )

        assert.strictEqual(stillBlockedBack._tag, "SessionNotFound")

        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [remoteRef], to: [localRef] }) },
          }),
        )
        assert.deepStrictEqual(yield* notices(b, remoteId), [
          noticeEnvelope(`You can now message: ${local.sessionId} (on ${a.id})`),
        ])
        yield* asRemote(
          b.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: a.id },
            params: { sessionId: local.sessionId },
            payload: { text: "remote to local" },
          }),
        )

        yield* until(a.run(inboxOf(local.sessionId)), (rows) => rows.some((r) => r.content.includes("remote to local")))

        const seen: Array<EventStream.Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )
        yield* until(
          Effect.sync(() => seen.flatMap((e) => (e.type === "server.connected" ? [e.environmentId] : []))),
          (owners) => owners.includes(a.id) && owners.includes(b.id),
        )
        yield* a.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: local.sessionId })))
        yield* b.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: remoteId })))

        yield* until(
          Effect.sync(() => seen.flatMap((e) => (e.type === "session.updated" ? [e.data.session] : []))),
          (sessions) => {
            const localRow = sessions.findLast((s) => s.sessionId === local.sessionId && s.environmentId === a.id)
            const remoteRow = sessions.findLast((s) => s.sessionId === remoteId && s.environmentId === b.id)

            return (
              localRow !== undefined &&
              remoteRow !== undefined &&
              localRow.to.some((t) => t.sessionId === remoteId && t.environmentId === b.id) &&
              remoteRow.to.some((t) => t.sessionId === local.sessionId && t.environmentId === a.id) &&
              remoteRow.to.some((t) => t.sessionId === entryId && t.environmentId === a.id)
            )
          },
        )

        yield* asEntry(
          a.raw["server.session"]["session.unlink"]({
            headers: {},
            payload: { spec: EdgeMutual.make({ sessions: [localRef, remoteRef] }) },
          }),
        )

        const afterUnlink = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              headers: { [ENVIRONMENT_ID_HEADER]: b.id },
              params: { sessionId: remoteId },
              payload: { text: "after unlink" },
            }),
          ),
        )

        assert.strictEqual(afterUnlink._tag, "SessionNotFound")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("vibest run --environment with --with links the remote session with local siblings immediately", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()

      const local = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", prompt: "local sibling", callerEnv: {} },
        }),
      )

      const remote = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: {
            agent: "general",
            environmentId: b.id,
            prompt: "remote sibling",
            with: [{ environmentId: a.id, sessionId: local.sessionId }],
            callerEnv: {},
          },
        }),
      )

      const remoteId = remote.sessionId
      const asLocal = asSession(local.sessionId, a.project)
      const asRemote = asSession(remoteId, b.project)

      yield* asLocal(
        a.raw["server.session"]["session.send"]({
          headers: { [ENVIRONMENT_ID_HEADER]: b.id },
          params: { sessionId: remoteId },
          payload: { text: "ping via --with" },
        }),
      )
      yield* until(b.run(inboxOf(remoteId)), (rows) => rows.some((r) => r.content.includes("ping via --with")))

      yield* asRemote(
        b.raw["server.session"]["session.send"]({
          headers: { [ENVIRONMENT_ID_HEADER]: a.id },
          params: { sessionId: local.sessionId },
          payload: { text: "pong via --with" },
        }),
      )
      yield* until(a.run(inboxOf(local.sessionId)), (rows) => rows.some((r) => r.content.includes("pong via --with")))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "invalid run --environment --with leaks no remote session; short prefixes and archived remote targets are refused",
    () =>
      Effect.gen(function* () {
        const { a, b, asEntry } = yield* twoMachines()

        const s1 = yield* asEntry(
          a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "s1", callerEnv: {} } }),
        )

        const r1 = { environmentId: a.id, sessionId: s1.sessionId }

        const invalidRun = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                environmentId: b.id,
                prompt: "should not start",
                with: [{ environmentId: a.id, sessionId: Session.Id.make("ses_00000000000000000000000000") }],
                callerEnv: {},
              },
            }),
          ),
        )

        assert.strictEqual(invalidRun._tag, "SessionNotFound")
        assert.lengthOf(b.runs, 0)

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: b.id, prompt: "r1", callerEnv: {} },
          }),
        )

        const remoteId = remote.sessionId
        const remoteRef = { sessionId: remoteId, environmentId: b.id }
        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [r1], to: [remoteRef] }) },
          }),
        )

        const prefix = remoteId.slice(0, 4)
        const headers = cliHeaders(a.project)

        const shortSend = yield* httpRequest(
          a.layout.socket,
          "POST",
          `/api/session/${prefix}/send`,
          { ...headers, [ENVIRONMENT_ID_HEADER]: b.id },
          JSON.stringify({ text: "short" }),
        )

        const shortLink = yield* httpRequest(
          a.layout.socket,
          "POST",
          `/api/session/link`,
          headers,
          JSON.stringify({ spec: { type: "directed", from: [r1], to: [{ environmentId: b.id, sessionId: prefix }] } }),
        )

        const shortRun = yield* httpRequest(
          a.layout.socket,
          "POST",
          "/api/session/run",
          headers,
          JSON.stringify({
            agent: "general",
            prompt: "short",
            callerEnv: {},
            with: [{ environmentId: b.id, sessionId: remoteId.slice(0, 20) }],
          }),
        )

        for (const response of [shortSend, shortLink, shortRun]) {
          assert.strictEqual(response.status, 400, response.body)
          assert.propertyVal(JSON.parse(response.body), "_tag", "InvalidRequest")
        }

        assert.isFalse((yield* b.run(inboxOf(remoteId))).some((row) => row.content.includes("short")))

        yield* b.db.session.endProcess(remoteId, "archived")
        yield* b.db.session.archive(remoteId)

        const archivedLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: { spec: EdgeDirected.make({ from: [r1], to: [remoteRef] }) },
            }),
          ),
        )

        assert.strictEqual(archivedLink._tag, "SessionNotFound")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a B-local child cannot relay through the initiator: nothing is queued for it on B", () =>
    Effect.gen(function* () {
      const { b, c, rbId, rcId } = yield* threeMachinesLinked()
      const child = Session.Id.make(newSessionId())
      const at = Date.now()

      yield* b.db.session.insertSession(
        peerRow(child, { name: "local child", createdAt: at, lastActiveAt: at }),
        b.project,
        { parentSessionId: rbId },
      )
      yield* b.db.session.linkSessions([
        { from: { environmentId: b.id, sessionId: child }, to: { environmentId: c.id, sessionId: rcId } },
      ])

      const sent = yield* Effect.flip(
        asSession(
          child,
          b.project,
        )(
          b.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: c.id },
            params: { sessionId: rcId },
            payload: { text: "from a local child" },
          }),
        ),
      )

      assert.strictEqual(sent._tag, "EnvironmentNotFound")
      assert.lengthOf(
        (yield* b.run(outboxRows)).filter((row) => row.sessionId === child),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "links and run --with require full owner references; a remote send resolves a prefix only within its owner",
    () =>
      Effect.gen(function* () {
        const { a, b, asEntry } = yield* twoMachines()

        const r1Id = Session.Id.make("ses_756c38b6101c4da9b8bab6339a")
        const r2Id = Session.Id.make("ses_756c38b6202d4da9b8bab6339b")
        const bRuntime = yield* b.run(FakeRuntime)

        for (const id of [r1Id, r2Id]) {
          const pane = `p-${id.slice(12, 16)}`
          yield* bRuntime.seedAgent(pane)
          yield* b.db.session.insertSession(peerRow(id, { name: "remote-worker" }), b.project, {
            cwd: b.directory,
            origin: { environmentId: a.id, projectId: a.project },
          })
          yield* b.db.session.startProcess(id, {
            harness: "pi",
            runtime: "herdr",
            terminal: { id: pane },
          })
        }

        const local = yield* asEntry(
          a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "local", callerEnv: {} } }),
        )

        const asLocal = asSession(local.sessionId, a.project)

        const invalid = yield* httpRequest(
          a.layout.socket,
          "POST",
          "/api/session/link",
          cliHeaders(a.project),
          JSON.stringify({
            spec: {
              type: "directed",
              from: [{ environmentId: a.id, sessionId: local.sessionId }],
              to: [{ sessionId: r1Id }],
            },
          }),
        )

        assert.strictEqual(invalid.status, 400, invalid.body)
        assert.propertyVal(JSON.parse(invalid.body), "_tag", "InvalidRequest")

        const linked1 = yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({
                from: [{ environmentId: a.id, sessionId: local.sessionId }],
                to: [{ environmentId: b.id, sessionId: r1Id }],
              }),
            },
          }),
        )

        assert.deepStrictEqual(linked1.edges, [
          { from: { environmentId: a.id, sessionId: local.sessionId }, to: { sessionId: r1Id, environmentId: b.id } },
        ])

        const targets = yield* a.db.session.linkedTargets(local.sessionId)
        assert.deepInclude(targets, { id: r1Id, environmentId: b.id, label: `on ${b.id}` })

        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({
                from: [{ environmentId: a.id, sessionId: local.sessionId }],
                to: [{ environmentId: b.id, sessionId: r2Id }],
              }),
            },
          }),
        )

        const ambigSend = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              headers: { [ENVIRONMENT_ID_HEADER]: b.id },
              params: { sessionId: "ses_756c38b6" },
              payload: { text: "ambig" },
            }),
          ),
        )

        assert.strictEqual(ambigSend._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigSend, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigSend.matches].sort(), [r1Id, r2Id].sort())
          assert.include(ambigSend.action, "Retry with more characters of the session id")
        }

        const sent = yield* asLocal(
          a.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: b.id },
            params: { sessionId: "ses_756c38b6101c" },
            payload: { text: "resolved-13-chars" },
          }),
        )

        assert.deepStrictEqual(sent, { environmentId: b.id, sessionId: r1Id })
        yield* until(b.run(inboxOf(r1Id)), (rows) => rows.some((r) => r.content.includes("resolved-13-chars")))

        const localWithRemote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              prompt: "ran with remote",
              with: [{ environmentId: b.id, sessionId: r2Id }],
              callerEnv: {},
            },
          }),
        )

        const asRun = asSession(localWithRemote.sessionId, a.project)
        yield* asRun(
          a.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: b.id },
            params: { sessionId: "ses_756c38b6202d" },
            payload: { text: "from ran --with" },
          }),
        )
        yield* until(b.run(inboxOf(r2Id)), (rows) => rows.some((r) => r.content.includes("from ran --with")))
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("equal bare IDs link and send independently; an archived local twin never masks a remote one", () =>
    Effect.gen(function* () {
      const { a, b, asEntry, entryId } = yield* twoMachines()
      const sessionId = Session.Id.make(newSessionId())
      const local = { environmentId: a.id, sessionId }
      const remote = { environmentId: b.id, sessionId }

      for (const owner of [a, b]) {
        yield* owner.db.session.insertSession(peerRow(sessionId), owner.project, {
          cwd: owner.directory,
          ...(owner === b && { origin: { environmentId: a.id, projectId: a.project, sessionId: entryId } }),
        })
        yield* owner.db.session.startProcess(sessionId, { harness: "pi", runtime: "fake" })
      }

      const api = a.raw["server.session"]
      const spec = EdgeMutual.make({ sessions: [local, remote] })
      const linked = yield* asEntry(api["session.link"]({ headers: {}, payload: { spec } }))
      assert.deepStrictEqual(linked.edges, [
        { from: local, to: remote },
        { from: remote, to: local },
      ])

      const send = (source: typeof a, target: Session.Ref, text: string) =>
        asSession(
          sessionId,
          source.project,
        )(
          source.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: target.environmentId },
            params: { sessionId },
            payload: { text },
          }),
        )

      assert.deepStrictEqual(yield* send(a, remote, "forward"), remote)
      assert.deepStrictEqual(yield* send(b, local, "reverse"), local)

      for (const [owner, text] of [
        [a, "reverse"],
        [b, "forward"],
      ] as const) {
        const rows = yield* until(owner.run(inboxOf(sessionId)), (items) => items.length === 1)
        assert.include(rows[0]!.content, text)
      }

      const ran = yield* asEntry(
        api["session.run"]({
          payload: { agent: "general", prompt: "link to both", callerEnv: {}, with: [local, remote] },
        }),
      )

      const targets = (yield* a.db.session.sessionEdges([ran.sessionId])).get(ran.sessionId)
      assert.isDefined(targets)
      assert.deepInclude(targets, local)
      assert.deepInclude(targets, remote)
      const unlinked = yield* asEntry(api["session.unlink"]({ headers: {}, payload: { spec } }))
      assert.deepStrictEqual(unlinked.edges, linked.edges)
      assert.strictEqual((yield* Effect.flip(send(b, local, "removed")))._tag, "SessionNotFound")
      yield* a.db.session.endProcess(sessionId, "archived")
      yield* a.db.session.archive(sessionId)

      const link = (to: Session.Ref) =>
        asEntry(
          api["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [{ environmentId: a.id, sessionId: entryId }], to: [to] }) },
          }),
        )

      assert.strictEqual((yield* Effect.flip(link(local)))._tag, "SessionNotFound")
      assert.deepStrictEqual((yield* link(remote)).edges, [
        { from: { environmentId: a.id, sessionId: entryId }, to: remote },
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("A reads B's link to C as its owner UUID and the bare session id", () =>
    Effect.gen(function* () {
      const { a, b, c, asEntry, entryId, rbId, rcId } = yield* threeMachinesLinked()

      const got = yield* withHeaders(a.raw["server.session"]["session.get"]({ params: { sessionId: rbId } }), {
        ...cliHeaders(),
        [ENVIRONMENT_ID_HEADER]: b.id,
      })

      const toC = got.session.to.find((ref) => ref.sessionId === rcId)

      const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
        left.sessionId.localeCompare(right.sessionId)

      assert.strictEqual(got.session.sessionId, rbId)
      assert.deepStrictEqual(
        [...got.session.to].sort(byId),
        [
          { environmentId: a.id, sessionId: entryId },
          { sessionId: rcId, environmentId: c.id },
        ].sort(byId),
      )
      assert.deepStrictEqual(toC, { sessionId: rcId, environmentId: c.id })

      if (toC === undefined) return

      const round = yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: rbId, environmentId: b.id }],
              to: [toC],
            }),
          },
        }),
      )

      assert.deepStrictEqual(round.edges, [
        { from: { sessionId: rbId, environmentId: b.id }, to: { sessionId: rcId, environmentId: c.id } },
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a remote child keeps its origin link to A and its link to C", () =>
    Effect.gen(function* () {
      const { a, b, c, asEntry, entryId, rcId } = yield* threeMachinesLinked()
      const child = Session.Id.make(newSessionId())
      const at = Date.now()

      const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
        left.sessionId.localeCompare(right.sessionId)

      yield* b.db.session.insertSession(
        peerRow(child, { name: "child of A", createdAt: at, lastActiveAt: at }),
        b.project,
        { origin: { environmentId: a.id, projectId: a.project, sessionId: entryId } },
      )
      yield* b.db.session.linkSessions([
        { from: { environmentId: b.id, sessionId: child }, to: { environmentId: c.id, sessionId: rcId } },
      ])

      const got = yield* withHeaders(a.raw["server.session"]["session.get"]({ params: { sessionId: child } }), {
        ...cliHeaders(),
        [ENVIRONMENT_ID_HEADER]: b.id,
      })

      assert.strictEqual(got.session.sessionId, child)
      assert.isNull(got.session.parentSessionId)
      assert.deepStrictEqual(
        [...got.session.to].sort(byId),
        [
          { environmentId: a.id, sessionId: entryId },
          { sessionId: rcId, environmentId: c.id },
        ].sort(byId),
      )
      assert.isUndefined(got.session.to.find((ref) => ref.environmentId === b.id))

      const round = yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: child, environmentId: b.id }],
              to: [{ sessionId: rcId, environmentId: c.id }],
            }),
          },
        }),
      )

      assert.deepStrictEqual(round.edges, [
        { from: { sessionId: child, environmentId: b.id }, to: { sessionId: rcId, environmentId: c.id } },
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "A preserves owners despite B's different labels for C and A across get, list, issue.get and session.updated",
    () =>
      Effect.gen(function* () {
        const { a, b, c, asEntry, entryId, rbId, rcId } = yield* threeMachinesLinked()
        const child = Session.Id.make(newSessionId())
        const at = Date.now()

        const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
          left.sessionId.localeCompare(right.sessionId)

        const expectedTo = [
          { environmentId: a.id, sessionId: entryId },
          { sessionId: rcId, environmentId: c.id },
          { environmentId: b.id, sessionId: rbId },
        ].sort(byId)

        const assertMapped = (row: Session.Info) => {
          assert.strictEqual(row.environmentId, b.id)
          assert.strictEqual(row.sessionId, child)
          assert.isNull(row.parentSessionId)
          assert.deepStrictEqual([...row.to].sort(byId), expectedTo)
        }

        yield* b.cli(
          b.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("worker"), target: ssh("c-host") },
          }),
        )
        yield* until(
          b.cli(b.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows.some((row) => row.name === "worker" && row.status === "connected"),
        )
        yield* b.db.remote.noteRemote({ id: a.id, name: "origin", callsMe: "mb" })

        yield* b.db.session.insertSession(
          peerRow(child, { name: "aliased child", createdAt: at, lastActiveAt: at }),
          b.project,
          { origin: { environmentId: a.id, projectId: a.project, sessionId: entryId } },
        )
        yield* b.db.session.linkSessions([
          { from: { environmentId: b.id, sessionId: child }, to: { environmentId: c.id, sessionId: rcId } },
          { from: { environmentId: b.id, sessionId: child }, to: { environmentId: b.id, sessionId: rbId } },
        ])

        const created = yield* asSession(
          rbId,
          b.project,
        )(
          b.raw["server.issue"]["issue.create"]({
            headers: {},
            payload: { title: "alias map", sessions: [{ environmentId: b.id, sessionId: child }] },
          }),
        )

        const seen: Array<EventStream.Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )
        yield* until(
          Effect.sync(() => seen.flatMap((event) => (event.type === "server.connected" ? [event.environmentId] : []))),
          (owners) => owners.includes(a.id) && owners.includes(b.id),
        )

        const direct: Array<EventStream.Item> = []
        yield* withHeaders(a.raw["server.event"]["event.subscribe"]({ query: {} }), {
          ...cliHeaders(),
          [ENVIRONMENT_ID_HEADER]: b.id,
        }).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => direct.push(event))))),
          Effect.forkScoped,
        )
        yield* until(
          Effect.sync(() => direct.some((event) => event.type === "server.connected")),
          (ready) => ready,
        )

        yield* b.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: child })))

        const updated = yield* until(
          Effect.sync(() =>
            seen.find(
              (event) =>
                event.type === "session.updated" &&
                event.environmentId === b.id &&
                event.data.session.sessionId === child,
            ),
          ),
          (event) => event !== undefined,
        )

        const forwarded = yield* until(
          Effect.sync(() =>
            direct.find(
              (event) =>
                event.type === "session.updated" &&
                event.environmentId === b.id &&
                event.data.session.sessionId === child,
            ),
          ),
          (event) => event !== undefined,
        )

        const got = yield* withHeaders(a.raw["server.session"]["session.get"]({ params: { sessionId: child } }), {
          ...cliHeaders(),
          [ENVIRONMENT_ID_HEADER]: b.id,
        })

        const listed = yield* withHeaders(
          a.raw["server.session"]["session.list"]({ headers: {}, query: { allProjects: true } }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id },
        )

        const listedRow = listed.data.find((session) => session.sessionId === child)
        const merged = yield* asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
        const mergedRow = merged.data.find((session) => session.sessionId === child)

        const issue = yield* withHeaders(
          a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: created.issueId } }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id },
        )

        const issueRow = issue.sessions.find((session) => session.sessionId === child)

        assert.isDefined(listedRow)
        assert.isDefined(mergedRow)
        assert.isDefined(issueRow)
        assert.isDefined(updated)
        assert.isDefined(forwarded)
        assertMapped(got.session)
        assertMapped(listedRow)
        assertMapped(mergedRow)
        assertMapped(issueRow)

        if (updated.type === "session.updated") assertMapped(updated.data.session)

        if (forwarded.type === "session.updated") assertMapped(forwarded.data.session)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a session on mb sending to a session on mc is refused on mb: nothing goes through A to mc", () =>
    Effect.gen(function* () {
      const { a, b, c, rbId, rcId } = yield* threeMachinesLinked()

      const sent = yield* Effect.flip(
        asSession(
          rbId,
          b.project,
        )(
          b.raw["server.session"]["session.send"]({
            headers: { [ENVIRONMENT_ID_HEADER]: c.id },
            params: { sessionId: rcId },
            payload: { text: "through A" },
          }),
        ),
      )

      assert.strictEqual(sent._tag, "EnvironmentNotFound")
      assert.lengthOf(yield* b.run(outboxRows), 0)
      assert.isFalse((yield* a.run(inboxOf(rcId))).some((r) => r.content.includes("through A")))
      assert.isFalse((yield* c.run(inboxOf(rcId))).some((r) => r.content.includes("through A")))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a link drawn on A from a session on mb to a session on A lets that session send; it arrives on A", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()

      const local = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", prompt: "local worker", callerEnv: {} },
        }),
      )

      const remote = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", environmentId: b.id, prompt: "remote worker", callerEnv: {} },
        }),
      )

      yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: remote.sessionId, environmentId: b.id }],
              to: [{ environmentId: a.id, sessionId: local.sessionId }],
            }),
          },
        }),
      )

      yield* asSession(
        remote.sessionId,
        b.project,
      )(
        b.raw["server.session"]["session.send"]({
          headers: { [ENVIRONMENT_ID_HEADER]: a.id },
          params: { sessionId: local.sessionId },
          payload: { text: "linked on A" },
        }),
      )

      yield* until(a.run(inboxOf(local.sessionId)), (rows) => rows.some((r) => r.content.includes("linked on A")))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "an item from mb for an A session with no link to mb is refused back to its sender; a linked one arrives",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId, asEntry } = yield* twoMachines()

        const local = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", prompt: "local worker", callerEnv: {} },
          }),
        )

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", environmentId: b.id, prompt: "remote worker", callerEnv: {} },
          }),
        )

        const queue = (recipient: string, message: string) =>
          b.run(
            Effect.flatMap(RemoteStore.Service, (store) =>
              store.sendToRemote(remote.sessionId, a.id, recipient, message),
            ),
          )

        assert.isTrue(yield* queue(local.sessionId, "not linked"))
        assert.isTrue(yield* queue(entryId, "to my creator"))
        yield* until(b.run(outboxRows), (rows) => rows.length === 0)
        yield* until(a.run(inboxOf(entryId)), (rows) => rows.some((r) => r.content.includes("to my creator")))
        assert.isFalse((yield* a.run(inboxOf(local.sessionId))).some((r) => r.content.includes("not linked")))
        yield* until(b.run(inboxOf(remote.sessionId)), (rows) =>
          rows.some((r) => r.content.includes(local.sessionId) && r.content.includes("was not delivered")),
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
