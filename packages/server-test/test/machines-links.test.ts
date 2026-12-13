import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus, SessionChanged } from "@vibest/core/bus"
import { Identity } from "@vibest/core/identity"
import { RemoteStore } from "@vibest/core/remote/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { EventStream } from "@vibest/schema/event-stream"
import { MACHINE_HEADER } from "@vibest/schema/headers"
import { EdgeDirected, EdgeMutual } from "@vibest/schema/session"
import { FakeRuntime, newSessionId, until } from "@vibest/testkit/fakes"
import { inboxOf, onB, outboxRows, peerSession, repoStack, twoMachines, ssh } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import type { TestOptions } from "@vibest/testkit/session"
import { Cause, Effect, Exit, Predicate, Stream } from "effect"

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
    yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: ssh("c-host") } }))
    yield* until(a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))), (rows) =>
      rows.every((r) => r.status === "connected"),
    )

    const onMb = yield* asEntry(
      a.raw["server.session"]["session.run"]({
        payload: { agent: "general", machine: "mb", prompt: "on b", callerEnv: {} },
      }),
    )

    const onMc = yield* asEntry(
      a.raw["server.session"]["session.run"]({
        payload: { agent: "general", machine: "mc", prompt: "on c", callerEnv: {} },
      }),
    )

    const rbId = onB(onMb.sessionId)
    const rcId = onB(onMc.sessionId)

    yield* asEntry(
      a.raw["server.session"]["session.link"]({
        headers: {},
        payload: {
          spec: EdgeDirected.make({
            from: [{ sessionId: rbId, machine: "mb" }],
            to: [{ sessionId: rcId, machine: "mc" }],
          }),
        },
      }),
    )

    return { net, a, b, c, rbId, rcId, asEntry, entryId }
  })

describe("cross-machine directed session graph", () => {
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
            payload: { agent: "general", machine: "mb", prompt: "remote worker", callerEnv: {} },
          }),
        )

        const remoteId = onB(remote.sessionId)
        const remoteRef = { sessionId: remote.sessionId, machine: "mb" }
        const localRef = { sessionId: local.sessionId }
        const asLocal = asSession(local.sessionId, a.project)
        const asRemote = asSession(remoteId, b.project)

        const blockedForward = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              params: { sessionId: remoteRef.sessionId },
              payload: { text: "blocked" },
            }),
          ),
        )

        assert.strictEqual(blockedForward._tag, "SessionNotFound", "B has no link from it, so B does not show it")

        const blockedBack = yield* Effect.flip(
          asRemote(
            b.raw["server.session"]["session.send"]({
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

        yield* asLocal(
          a.raw["server.session"]["session.send"]({
            params: { sessionId: remoteRef.sessionId },
            payload: { text: "local to remote" },
          }),
        )

        const bInbox = yield* until(b.run(inboxOf(remoteId)), (rows) =>
          rows.some((r) => r.content.includes("local to remote")),
        )

        assert.isTrue(bInbox.some((r) => r.content.includes("local to remote")))

        const stillBlockedBack = yield* Effect.flip(
          asRemote(
            b.raw["server.session"]["session.send"]({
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
        yield* asRemote(
          b.raw["server.session"]["session.send"]({
            params: { sessionId: local.sessionId },
            payload: { text: "remote to local" },
          }),
        )

        const aInbox = yield* until(a.run(inboxOf(local.sessionId)), (rows) =>
          rows.some((r) => r.content.includes("remote to local")),
        )

        assert.isTrue(aInbox.some((r) => r.content.includes("remote to local")))

        const seen: Array<EventStream.Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )
        yield* until(
          Effect.sync(() => seen.flatMap((e) => (e.type === "server.connected" ? [e.machine] : []))),
          (machines) => machines.includes(undefined) && machines.includes("mb"),
        )
        yield* a.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: local.sessionId })))
        yield* b.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: remoteId })))

        const rows = yield* until(
          Effect.sync(() => seen.flatMap((e) => (e.type === "session.updated" ? [e.data.session] : []))),
          (sessions) => {
            const localRow = sessions.findLast((s) => s.sessionId === local.sessionId && s.machine === undefined)
            const remoteRow = sessions.findLast((s) => s.sessionId === `mb/${remoteId}` && s.machine === "mb")

            return (
              localRow !== undefined &&
              remoteRow !== undefined &&
              localRow.to.some((t) => t.sessionId === remoteId && t.machine === "mb") &&
              remoteRow.to.some((t) => t.sessionId === local.sessionId && t.machine === undefined) &&
              remoteRow.to.some((t) => t.sessionId === entryId && t.machine === undefined)
            )
          },
        )

        assert.isNotEmpty(rows)

        yield* asEntry(
          a.raw["server.session"]["session.unlink"]({
            headers: {},
            payload: { spec: EdgeMutual.make({ sessions: [localRef, remoteRef] }) },
          }),
        )

        const afterUnlink = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              params: { sessionId: remoteRef.sessionId },
              payload: { text: "after unlink" },
            }),
          ),
        )

        assert.strictEqual(afterUnlink._tag, "SessionNotFound")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("vibest run --machine with --with links the remote session with local siblings immediately", () =>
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
            machine: "mb",
            prompt: "remote sibling",
            with: [{ sessionId: local.sessionId }],
            callerEnv: {},
          },
        }),
      )

      const remoteId = onB(remote.sessionId)
      const asLocal = asSession(local.sessionId, a.project)
      const asRemote = asSession(remoteId, b.project)

      yield* asLocal(
        a.raw["server.session"]["session.send"]({
          params: { sessionId: remote.sessionId },
          payload: { text: "ping via --with" },
        }),
      )
      yield* until(b.run(inboxOf(remoteId)), (rows) => rows.some((r) => r.content.includes("ping via --with")))

      yield* asRemote(
        b.raw["server.session"]["session.send"]({
          params: { sessionId: local.sessionId },
          payload: { text: "pong via --with" },
        }),
      )
      yield* until(a.run(inboxOf(local.sessionId)), (rows) => rows.some((r) => r.content.includes("pong via --with")))
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "invalid run --machine --with leaks no remote session; short prefixes and archived remote targets are refused",
    () =>
      Effect.gen(function* () {
        const { a, b, asEntry } = yield* twoMachines()

        const s1 = yield* asEntry(
          a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "s1", callerEnv: {} } }),
        )

        const r1 = { sessionId: s1.sessionId }

        const invalidRun = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                machine: "mb",
                prompt: "should not start",
                with: [{ sessionId: "ses_00000000000000000000000000" }],
                callerEnv: {},
              },
            }),
          ),
        )

        assert.strictEqual(invalidRun._tag, "SessionNotFound")
        assert.lengthOf(b.runs, 0)

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "r1", callerEnv: {} },
          }),
        )

        const remoteId = onB(remote.sessionId)
        const remoteRef = { sessionId: remoteId, machine: "mb" }
        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [r1], to: [remoteRef] }) },
          }),
        )

        const asS1 = asSession(s1.sessionId, a.project)

        const shortSend = yield* Effect.flip(
          asS1(
            a.raw["server.session"]["session.send"]({
              params: { sessionId: remoteId.slice(0, 4) },
              payload: { text: "short" },
            }),
          ),
        )

        assert.strictEqual(shortSend._tag, "SessionNotFound")

        const shortLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: {
                spec: EdgeDirected.make({ from: [r1], to: [{ sessionId: remoteId.slice(0, 4), machine: "mb" }] }),
              },
            }),
          ),
        )

        assert.strictEqual(shortLink._tag, "SessionNotFound")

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
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a B-local child cannot relay through the initiator: nothing is queued for it on B", () =>
    Effect.gen(function* () {
      const { b, c, rbId, rcId } = yield* threeMachinesLinked()
      const child = newSessionId()
      const at = Date.now()
      const cId = (yield* c.run(Identity.Service)).id

      yield* b.db.session.insertSession(
        { ...peerSession, id: child, name: "local child", createdAt: at, lastActiveAt: at },
        b.project,
        { parentSessionId: rbId },
      )
      yield* b.db.session.linkSessions([{ from: child, to: rcId, machineId: cId }])

      const sent = yield* Effect.exit(
        asSession(
          child,
          b.project,
        )(
          b.raw["server.session"]["session.send"]({
            params: { sessionId: rcId },
            payload: { text: "from a local child" },
          }),
        ),
      )

      assert.isTrue(Exit.isFailure(sent) && String(Cause.squash(sent.cause)).includes("nothing was sent"))
      assert.lengthOf(
        (yield* b.run(outboxRows)).filter((row) => row.sessionId === child),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "unqualified remote prefix resolution works in Session.Link and run --with, surfaces remote linkedTargets, and completes AmbiguousSession on a longer prefix",
    () =>
      Effect.gen(function* () {
        const { a, b, asEntry } = yield* twoMachines()

        const r1Id = "ses_756c38b6101c4da9b8bab6339a"
        const r2Id = "ses_756c38b6202d4da9b8bab6339b"
        const bRuntime = yield* b.run(FakeRuntime)

        for (const id of [r1Id, r2Id]) {
          const pane = `p-${id.slice(12, 16)}`
          yield* bRuntime.seedAgent(pane)
          yield* b.db.session.insertSession(
            {
              ...peerSession,
              id,
              name: "remote-worker",
              createdAt: 1,
              lastActiveAt: 1,
            },
            b.project,
            { cwd: b.directory, origin: { machineId: a.id, projectId: a.project } },
          )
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

        const ambigLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: {
                spec: EdgeDirected.make({
                  from: [{ sessionId: local.sessionId }],
                  to: [{ sessionId: "ses_756c38b6" }],
                }),
              },
            }),
          ),
        )

        assert.strictEqual(ambigLink._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigLink, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigLink.matches].sort(), [r1Id, r2Id].sort())
          assert.include(ambigLink.action, "Retry with more characters of the session id")
        }

        const linked1 = yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({
                from: [{ sessionId: local.sessionId }],
                to: [{ sessionId: "ses_756c38b6101c" }],
              }),
            },
          }),
        )

        assert.deepStrictEqual(linked1.edges, [
          { from: { sessionId: local.sessionId }, to: { sessionId: r1Id, machine: "mb" } },
        ])

        const targets = yield* a.db.session.linkedTargets(local.sessionId)
        assert.deepInclude(targets, { id: r1Id, label: "on mb" })

        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({
                from: [{ sessionId: local.sessionId }],
                to: [{ sessionId: "ses_756c38b6202d" }],
              }),
            },
          }),
        )

        const ambigSend = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({
              params: { sessionId: "mb/ses_756c38b6" },
              payload: { text: "ambig" },
            }),
          ),
        )

        assert.strictEqual(ambigSend._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigSend, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigSend.matches].sort(), [`mb/${r1Id}`, `mb/${r2Id}`].sort())
        }

        const sent = yield* asLocal(
          a.raw["server.session"]["session.send"]({
            params: { sessionId: "mb/ses_756c38b6101c" },
            payload: { text: "resolved-13-chars" },
          }),
        )

        assert.strictEqual(sent.sessionId, `mb/${r1Id}`)
        yield* until(b.run(inboxOf(r1Id)), (rows) => rows.some((r) => r.content.includes("resolved-13-chars")))

        const localWithRemote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              prompt: "ran with unqualified remote",
              with: [{ sessionId: "ses_756c38b6202d" }],
              callerEnv: {},
            },
          }),
        )

        const asRun = asSession(localWithRemote.sessionId, a.project)
        yield* asRun(
          a.raw["server.session"]["session.send"]({
            params: { sessionId: "mb/ses_756c38b6202d" },
            payload: { text: "from ran --with" },
          }),
        )
        yield* until(b.run(inboxOf(r2Id)), (rows) => rows.some((r) => r.content.includes("from ran --with")))
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "local+remote prefix collisions return AmbiguousSession on Session.Link and run --with (including archived local), and a longer prefix completes",
    () =>
      Effect.gen(function* () {
        const { a, b, asEntry } = yield* twoMachines()

        const localCollidingId = "ses_756c38b6101c4da9b8bab6339a"
        const remoteCollidingId = "ses_756c38b6202d4da9b8bab6339b"
        const aRuntime = yield* a.run(FakeRuntime)
        const bRuntime = yield* b.run(FakeRuntime)

        yield* aRuntime.seedAgent("p-local-col")
        yield* a.db.session.insertSession(
          { ...peerSession, id: localCollidingId, name: "local-col", createdAt: 1, lastActiveAt: 1 },
          a.project,
          { cwd: a.directory },
        )
        yield* a.db.session.startProcess(localCollidingId, {
          harness: "pi",
          runtime: "herdr",
          terminal: { id: "p-local-col" },
        })

        yield* bRuntime.seedAgent("p-remote-col")
        yield* b.db.session.insertSession(
          { ...peerSession, id: remoteCollidingId, name: "remote-col", createdAt: 1, lastActiveAt: 1 },
          b.project,
          { cwd: b.directory, origin: { machineId: a.id, projectId: a.project } },
        )
        yield* b.db.session.startProcess(remoteCollidingId, {
          harness: "pi",
          runtime: "herdr",
          terminal: { id: "p-remote-col" },
        })

        const peer = yield* asEntry(
          a.raw["server.session"]["session.run"]({ payload: { agent: "general", prompt: "peer", callerEnv: {} } }),
        )

        const ambigLiveLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: {
                spec: EdgeDirected.make({ from: [{ sessionId: peer.sessionId }], to: [{ sessionId: "ses_756c38b6" }] }),
              },
            }),
          ),
        )

        assert.strictEqual(ambigLiveLink._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigLiveLink, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigLiveLink.matches].sort(), [localCollidingId, remoteCollidingId].sort())
        }

        const ambigLiveRun = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                prompt: "colliding --with",
                with: [{ sessionId: "ses_756c38b6" }],
                callerEnv: {},
              },
            }),
          ),
        )

        assert.strictEqual(ambigLiveRun._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigLiveRun, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigLiveRun.matches].sort(), [localCollidingId, remoteCollidingId].sort())
        }

        yield* a.db.session.endProcess(localCollidingId, "archived")
        yield* a.db.session.archive(localCollidingId)

        const ambigArchivedLocalLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: {
                spec: EdgeDirected.make({ from: [{ sessionId: peer.sessionId }], to: [{ sessionId: "ses_756c38b6" }] }),
              },
            }),
          ),
        )

        assert.strictEqual(ambigArchivedLocalLink._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigArchivedLocalLink, "AmbiguousSession")) {
          assert.deepStrictEqual(
            [...ambigArchivedLocalLink.matches].sort(),
            [localCollidingId, remoteCollidingId].sort(),
          )
        }

        const completedRemote = yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({
                from: [{ sessionId: peer.sessionId }],
                to: [{ sessionId: "ses_756c38b6202d" }],
              }),
            },
          }),
        )

        assert.deepStrictEqual(completedRemote.edges, [
          { from: { sessionId: peer.sessionId }, to: { sessionId: remoteCollidingId, machine: "mb" } },
        ])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("A reads B's link to C as that machine and the bare session id", () =>
    Effect.gen(function* () {
      const { a, asEntry, entryId, rbId, rcId } = yield* threeMachinesLinked()

      const got = yield* a.cli(a.raw["server.session"]["session.get"]({ params: { sessionId: `mb/${rbId}` } }))

      const toC = got.session.to.find((ref) => ref.sessionId === rcId)

      const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
        left.sessionId.localeCompare(right.sessionId)

      assert.strictEqual(got.session.sessionId, `mb/${rbId}`)
      assert.deepStrictEqual(
        [...got.session.to].sort(byId),
        [{ sessionId: entryId }, { sessionId: rcId, machine: "mc" }].sort(byId),
      )
      assert.deepStrictEqual(toC, { sessionId: rcId, machine: "mc" })

      if (toC === undefined) return

      const round = yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: rbId, machine: "mb" }],
              to: [toC],
            }),
          },
        }),
      )

      assert.deepStrictEqual(round.edges, [
        { from: { sessionId: rbId, machine: "mb" }, to: { sessionId: rcId, machine: "mc" } },
      ])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a remote child keeps its origin link to A and its link to C", () =>
    Effect.gen(function* () {
      const { a, b, c, asEntry, entryId, rcId } = yield* threeMachinesLinked()
      const child = newSessionId()
      const cId = (yield* c.run(Identity.Service)).id
      const at = Date.now()

      const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
        left.sessionId.localeCompare(right.sessionId)

      yield* b.db.session.insertSession(
        { ...peerSession, id: child, name: "child of A", createdAt: at, lastActiveAt: at },
        b.project,
        { origin: { machineId: a.id, projectId: a.project, sessionId: entryId } },
      )
      yield* b.db.session.linkSessions([{ from: child, to: rcId, machineId: cId }])

      const got = yield* a.cli(a.raw["server.session"]["session.get"]({ params: { sessionId: `mb/${child}` } }))

      assert.strictEqual(got.session.sessionId, `mb/${child}`)
      assert.isNull(got.session.parentSessionId)
      assert.deepStrictEqual(
        [...got.session.to].sort(byId),
        [{ sessionId: entryId }, { sessionId: rcId, machine: "mc" }].sort(byId),
      )
      assert.isUndefined(got.session.to.find((ref) => ref.sessionId === `mb/${entryId}` || ref.machine === "mb"))

      const round = yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: child, machine: "mb" }],
              to: [{ sessionId: rcId, machine: "mc" }],
            }),
          },
        }),
      )

      assert.deepStrictEqual(round.edges, [
        { from: { sessionId: child, machine: "mb" }, to: { sessionId: rcId, machine: "mc" } },
      ])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("A maps B's aliases for C and A to A's names across get, list, issue.get and session.updated", () =>
    Effect.gen(function* () {
      const { a, b, c, asEntry, entryId, rbId, rcId } = yield* threeMachinesLinked()
      const cId = (yield* c.run(Identity.Service)).id
      const child = newSessionId()
      const at = Date.now()
      const qualified = `mb/${child}`

      const byId = (left: { readonly sessionId: string }, right: { readonly sessionId: string }) =>
        left.sessionId.localeCompare(right.sessionId)

      const expectedTo = [{ sessionId: entryId }, { sessionId: rcId, machine: "mc" }, { sessionId: `mb/${rbId}` }].sort(
        byId,
      )

      const assertMapped = (row: {
        readonly parentSessionId: string | null
        readonly to: ReadonlyArray<{
          readonly sessionId: string
          readonly machine?: string | undefined
          readonly machineId?: string | undefined
        }>
      }) => {
        assert.isNull(row.parentSessionId)
        assert.deepStrictEqual([...row.to].sort(byId), expectedTo)
        assert.isUndefined(
          row.to.find((ref) => ref.machine === "worker" || ref.machine === "origin" || ref.machineId !== undefined),
        )
      }

      yield* b.cli(b.raw["server.machine"]["machine.add"]({ payload: { name: "worker", target: ssh("c-host") } }))
      yield* until(b.cli(b.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))), (rows) =>
        rows.some((row) => row.name === "worker" && row.status === "connected"),
      )
      yield* b.db.remote.noteRemote({ id: a.id, name: "origin", callsMe: "mb" })

      yield* b.db.session.insertSession(
        { ...peerSession, id: child, name: "aliased child", createdAt: at, lastActiveAt: at },
        b.project,
        { origin: { machineId: a.id, projectId: a.project, sessionId: entryId } },
      )
      yield* b.db.session.linkSessions([
        { from: child, to: rcId, machineId: cId },
        { from: child, to: rbId },
      ])

      const created = yield* asSession(
        rbId,
        b.project,
      )(
        b.raw["server.issue"]["issue.create"]({
          headers: {},
          payload: { title: "alias map", sessions: [child] },
        }),
      )

      const seen: Array<EventStream.Item> = []
      yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
        Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
        Effect.forkScoped,
      )
      yield* until(
        Effect.sync(() => seen.flatMap((event) => (event.type === "server.connected" ? [event.machine] : []))),
        (machines) => machines.includes(undefined) && machines.includes("mb"),
      )

      const direct: Array<EventStream.Item> = []
      yield* withHeaders(a.raw["server.event"]["event.subscribe"]({ query: {} }), {
        ...cliHeaders(),
        [MACHINE_HEADER]: "mb",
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
              event.type === "session.updated" && event.machine === "mb" && event.data.session.sessionId === qualified,
          ),
        ),
        (event) => event !== undefined,
      )

      const forwarded = yield* until(
        Effect.sync(() =>
          direct.find((event) => event.type === "session.updated" && event.data.session.sessionId === qualified),
        ),
        (event) => event !== undefined,
      )

      const got = yield* a.cli(a.raw["server.session"]["session.get"]({ params: { sessionId: qualified } }))

      const listed = yield* withHeaders(
        a.raw["server.session"]["session.list"]({ headers: {}, query: { allProjects: true } }),
        { ...cliHeaders(), [MACHINE_HEADER]: "mb" },
      )

      const listedRow = listed.data.find((session) => session.sessionId === qualified)
      const merged = yield* asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
      const mergedRow = merged.data.find((session) => session.sessionId === qualified)

      const issue = yield* withHeaders(
        a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: created.issueId } }),
        { ...cliHeaders(), [MACHINE_HEADER]: "mb" },
      )

      const issueRow = issue.sessions.find((session) => session.sessionId === qualified)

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
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a session on mb sending to a session on mc is refused on mb: nothing goes through A to mc", () =>
    Effect.gen(function* () {
      const { a, b, c, rbId, rcId } = yield* threeMachinesLinked()

      const sent = yield* Effect.flip(
        asSession(
          rbId,
          b.project,
        )(b.raw["server.session"]["session.send"]({ params: { sessionId: rcId }, payload: { text: "through A" } })),
      )

      assert.strictEqual(sent._tag, "SessionNotFound")
      assert.lengthOf(yield* b.run(outboxRows), 0)
      assert.isFalse((yield* a.run(inboxOf(rcId))).some((r) => r.content.includes("through A")))
      assert.isFalse((yield* c.run(inboxOf(rcId))).some((r) => r.content.includes("through A")))
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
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
          payload: { agent: "general", machine: "mb", prompt: "remote worker", callerEnv: {} },
        }),
      )

      yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({
              from: [{ sessionId: remote.sessionId, machine: "mb" }],
              to: [{ sessionId: local.sessionId }],
            }),
          },
        }),
      )

      yield* asSession(
        onB(remote.sessionId),
        b.project,
      )(
        b.raw["server.session"]["session.send"]({
          params: { sessionId: local.sessionId },
          payload: { text: "linked on A" },
        }),
      )

      yield* until(a.run(inboxOf(local.sessionId)), (rows) => rows.some((r) => r.content.includes("linked on A")))
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an item from mb for an A session with no link to mb is refused back to its sender; a linked one arrives",
    () =>
      Effect.gen(function* () {
        const { a, b, entryId, asEntry } = yield* twoMachines()
        const aId = (yield* a.run(Identity.Service)).id

        const local = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", prompt: "local worker", callerEnv: {} },
          }),
        )

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "remote worker", callerEnv: {} },
          }),
        )

        const queue = (recipient: string, message: string) =>
          b.run(
            Effect.flatMap(RemoteStore.Service, (store) =>
              store.sendToRemote(onB(remote.sessionId), aId, recipient, message),
            ),
          )

        assert.isTrue(yield* queue(local.sessionId, "not linked"))
        assert.isTrue(yield* queue(entryId, "to my creator"))
        yield* until(b.run(outboxRows), (rows) => rows.length === 0)
        yield* until(a.run(inboxOf(entryId)), (rows) => rows.some((r) => r.content.includes("to my creator")))
        assert.isFalse((yield* a.run(inboxOf(local.sessionId))).some((r) => r.content.includes("not linked")))
        yield* until(b.run(inboxOf(onB(remote.sessionId))), (rows) =>
          rows.some((r) => r.content.includes(local.sessionId) && r.content.includes("was not delivered")),
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
