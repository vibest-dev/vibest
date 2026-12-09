import { assert, describe, it } from "@effect/vitest"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { RemoteStore } from "@vibest/core/remote/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { EdgeDirected, EdgeMutual } from "@vibest/protocol/schemas"
import { FakeRuntime, newSessionId, until, untilVirtual, yieldToIo } from "@vibest/testkit/fakes"
import { inboxOf, outboxRows, peerSession, repoStack, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import type { TestOptions } from "@vibest/testkit/session"
import { Cause, Deferred, Effect, Exit, Fiber, Predicate, Stream } from "effect"

const asSession =
  (sessionId: string, projectId: string) =>
  <A, E>(effect: Effect.Effect<A, E>) =>
    withHeaders(effect, sessionHeaders({ sessionId, projectId }))

const threeMachinesLinked = (
  options: { readonly a?: TestOptions; readonly b?: TestOptions; readonly c?: TestOptions } = {},
) =>
  Effect.gen(function* () {
    const { net, a, b, asEntry } = yield* twoMachines(options)
    const c = yield* repoStack(net, options.c)
    net.route("c-host", c.layout.socket)
    yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mc", target: "c-host" } }))
    yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) =>
      rows.every((r) => r.state === "connected"),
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

    const rbId = onMb.id
    const rcId = onMc.id

    yield* asEntry(
      a.raw["server.session"]["session.link"]({
        headers: {},
        payload: {
          spec: EdgeDirected.make({ from: [{ id: rbId, machine: "mb" }], to: [{ id: rcId, machine: "mc" }] }),
        },
      }),
    )

    return { net, a, b, c, rbId, rcId, asEntry }
  })

const heldOn = (machine: string) =>
  Effect.gen(function* () {
    const store = yield* RemoteStore.Service
    const row = yield* store.machineNamed(machine)

    return row === undefined ? [] : yield* store.heldFor(row.remoteId)
  })

const notDeliveredTo = (rbId: string, rcId: string) =>
  Effect.map(inboxOf(rbId), (rows) =>
    rows.filter((r) => r.content.includes(`A message to ${rcId} on mc was not delivered`)),
  )

type Machine = Effect.Success<ReturnType<typeof twoMachines>>["a"]

const toldOnce = (a: Machine, b: Machine, rbId: string, rcId: string) =>
  Effect.gen(function* () {
    yield* until(b.run(notDeliveredTo(rbId, rcId)), (rows) => rows.length >= 1)
    yield* until(a.run(heldOn("mb")), (rows) => rows.length === 0)
    assert.lengthOf(yield* a.run(heldOn("mc")), 0)
    assert.lengthOf(yield* b.run(notDeliveredTo(rbId, rcId)), 1)
  })

describe("cross-machine directed session graph", () => {
  it.effect("Session.Link/Unlink across local<->remote enforces directed sends and updates WatchSession.to", () =>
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

      const remoteId = remote.id
      const remoteRef = { id: remote.id, machine: "mb" }
      const localRef = { id: local.id }
      const asLocal = asSession(local.id, a.project)
      const asRemote = asSession(remoteId, b.project)

      const blockedForward = yield* Effect.flip(
        asLocal(
          a.raw["server.session"]["session.send"]({
            params: { id: remoteRef.id },
            payload: { message: "blocked" },
          }),
        ),
      )

      assert.strictEqual(blockedForward._tag, "Forbidden")

      const blockedBack = yield* Effect.flip(
        asRemote(
          b.raw["server.session"]["session.send"]({ params: { id: local.id }, payload: { message: "blocked back" } }),
        ),
      )

      assert.strictEqual(blockedBack._tag, "NoSuchSession")

      yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: { spec: EdgeDirected.make({ from: [localRef], to: [remoteRef] }) },
        }),
      )

      yield* asLocal(
        a.raw["server.session"]["session.send"]({
          params: { id: remoteRef.id },
          payload: { message: "local to remote" },
        }),
      )

      const bInbox = yield* until(b.run(inboxOf(remoteId)), (rows) =>
        rows.some((r) => r.content.includes("local to remote")),
      )

      assert.isTrue(bInbox.some((r) => r.content.includes("local to remote")))

      const stillBlockedBack = yield* Effect.flip(
        asRemote(
          b.raw["server.session"]["session.send"]({ params: { id: local.id }, payload: { message: "still blocked" } }),
        ),
      )

      assert.strictEqual(stillBlockedBack._tag, "NoSuchSession")

      yield* asEntry(
        a.raw["server.session"]["session.link"]({
          headers: {},
          payload: { spec: EdgeDirected.make({ from: [remoteRef], to: [localRef] }) },
        }),
      )
      yield* asRemote(
        b.raw["server.session"]["session.send"]({
          params: { id: local.id },
          payload: { message: "remote to local" },
        }),
      )

      const aInbox = yield* until(a.run(inboxOf(local.id)), (rows) =>
        rows.some((r) => r.content.includes("remote to local")),
      )

      assert.isTrue(aInbox.some((r) => r.content.includes("remote to local")))

      const [snap] = yield* until(
        a.cli(
          a.raw["server.watch"]
            ["watch.subscribe"]({})
            .pipe(Effect.flatMap((stream) => stream.pipe(Stream.take(1), Stream.runCollect))),
        ),
        (chunk) => {
          const first = chunk[0]

          if (first === undefined || !Predicate.isTagged(first, "Snapshot")) return false
          const localRow = first.sessions.find((s) => s.id === local.id && s.machine === undefined)
          const remoteRow = first.sessions.find((s) => s.id === remoteId && s.machine === "mb")

          return (
            localRow !== undefined &&
            remoteRow !== undefined &&
            localRow.to.some((t) => t.id === remoteId && t.machine === "mb") &&
            remoteRow.to.some((t) => t.id === local.id) &&
            remoteRow.to.some((t) => t.id === entryId)
          )
        },
      )

      assert.isDefined(snap)

      yield* asEntry(
        a.raw["server.session"]["session.unlink"]({
          headers: {},
          payload: { spec: EdgeMutual.make({ ids: [localRef, remoteRef] }) },
        }),
      )

      const afterUnlink = yield* Effect.flip(
        asLocal(
          a.raw["server.session"]["session.send"]({
            params: { id: remoteRef.id },
            payload: { message: "after unlink" },
          }),
        ),
      )

      assert.strictEqual(afterUnlink._tag, "Forbidden")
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
            with: [{ id: local.id }],
            callerEnv: {},
          },
        }),
      )

      const remoteId = remote.id
      const asLocal = asSession(local.id, a.project)
      const asRemote = asSession(remoteId, b.project)

      yield* asLocal(
        a.raw["server.session"]["session.send"]({
          params: { id: remoteId },
          payload: { message: "ping via --with" },
        }),
      )
      yield* until(b.run(inboxOf(remoteId)), (rows) => rows.some((r) => r.content.includes("ping via --with")))

      yield* asRemote(
        b.raw["server.session"]["session.send"]({ params: { id: local.id }, payload: { message: "pong via --with" } }),
      )
      yield* until(a.run(inboxOf(local.id)), (rows) => rows.some((r) => r.content.includes("pong via --with")))
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("remote A -> remote B linked send relays through the initiator machine", () =>
    Effect.gen(function* () {
      const { b, c, rbId, rcId } = yield* threeMachinesLinked()

      const asRb = asSession(rbId, b.project)
      yield* asRb(
        b.raw["server.session"]["session.send"]({ params: { id: rcId }, payload: { message: "relay from mb to mc" } }),
      )

      const cInbox = yield* until(c.run(inboxOf(rcId)), (rows) =>
        rows.some((r) => r.content.includes("relay from mb to mc")),
      )

      assert.isTrue(cInbox.some((r) => r.content.includes("relay from mb to mc")))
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

        const r1 = { id: s1.id }

        const invalidRun = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: {
                agent: "general",
                machine: "mb",
                prompt: "should not start",
                with: [{ id: "ses_00000000000000000000000000" }],
                callerEnv: {},
              },
            }),
          ),
        )

        assert.strictEqual(invalidRun._tag, "NoSuchSession")
        assert.lengthOf(b.runs, 0)

        const remote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "r1", callerEnv: {} },
          }),
        )

        const remoteId = remote.id
        const remoteRef = { id: remoteId, machine: "mb" }
        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeDirected.make({ from: [r1], to: [remoteRef] }) },
          }),
        )

        const asS1 = asSession(s1.id, a.project)

        const shortSend = yield* Effect.flip(
          asS1(
            a.raw["server.session"]["session.send"]({
              params: { id: remoteId.slice(0, 4) },
              payload: { message: "short" },
            }),
          ),
        )

        assert.strictEqual(shortSend._tag, "NoSuchSession")

        const shortLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: { spec: EdgeDirected.make({ from: [r1], to: [{ id: remoteId.slice(0, 4), machine: "mb" }] }) },
            }),
          ),
        )

        assert.strictEqual(shortLink._tag, "NoSuchSession")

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

        assert.strictEqual(archivedLink._tag, "NoSuchSession")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  const relayHeldOnA = (options: { readonly a?: TestOptions } = {}) =>
    Effect.gen(function* () {
      const linked = yield* threeMachinesLinked(options)
      const { net, a, b, rbId, rcId } = linked

      net.fail("c-host", 255, "connection refused")
      yield* net.cutAll("c-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({})),
        (rows) => rows.find((r) => r.name === "mc")?.state === "unreachable",
      )

      yield* asSession(
        rbId,
        b.project,
      )(b.raw["server.session"]["session.send"]({ params: { id: rcId }, payload: { message: "queued while mc down" } }))

      const held = yield* until(a.run(heldOn("mc")), (rows) => rows.length === 1)
      assert.strictEqual(held[0]!.recipient, rcId)
      assert.lengthOf(yield* until(b.run(outboxRows), (rows) => rows.length === 0), 0)

      return linked
    })

  it.effect(
    "a relay to a known machine that is down is held on the initiator and reaches it once after it reconnects",
    () =>
      Effect.gen(function* () {
        const { net, a, c, rcId } = yield* relayHeldOnA()

        net.route("c-host", c.layout.socket)
        yield* untilVirtual(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) =>
          rows.every((r) => r.state === "connected"),
        )

        const delivered = yield* until(c.run(inboxOf(rcId)), (rows) =>
          rows.some((r) => r.content.includes("queued while mc down")),
        )

        assert.lengthOf(
          delivered.filter((r) => r.content.includes("queued while mc down")),
          1,
        )
        assert.lengthOf(yield* until(a.run(heldOn("mc")), (rows) => rows.length === 0), 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("removing the machine a relay is held for tells the sender on its own machine, once", () =>
    Effect.gen(function* () {
      const { a, b, rbId, rcId } = yield* relayHeldOnA()

      yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } }))

      yield* toldOnce(a, b, rbId, rcId)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  const failOnce = <A>(match: (input: A) => boolean) => {
    const state = { armed: false }

    return {
      armed: () => state.armed,
      arm: () => (state.armed = true),
      gate: (input: A) => {
        if (!state.armed || !match(input)) return false
        state.armed = false

        return true
      },
    }
  }

  it.effect(
    "a crash between telling the sender and dropping the held relay leaves neither, so the retry tells it once",
    () =>
      Effect.gen(function* () {
        const ack = failOnce<ReadonlyArray<string>>((ids) => ids.length > 0)

        const { a, b, rbId, rcId } = yield* relayHeldOnA({
          a: {
            remoteStore: (store) => ({
              ...store,
              ackOutbox: (remoteId, ids) =>
                ack.gate(ids) ? Effect.die("crash before the ack") : store.ackOutbox(remoteId, ids),
            }),
          },
        })

        ack.arm()
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } }))),
          ),
        )
        assert.lengthOf(yield* a.run(heldOn("mc")), 1)
        yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } }))
        yield* toldOnce(a, b, rbId, rcId)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a crash while telling the sender keeps the held relay, so the retry still tells it", () =>
    Effect.gen(function* () {
      const notice = failOnce<{ readonly content: string }>((row) => row.content.includes("was not delivered"))

      const { a, b, rbId, rcId } = yield* relayHeldOnA({
        a: {
          remoteStore: (store) => ({
            ...store,
            holdSend: (row) => (notice.gate(row) ? Effect.die("crash while telling") : store.holdSend(row)),
          }),
        },
      })

      notice.arm()
      assert.isTrue(
        Exit.isFailure(
          yield* Effect.exit(a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } }))),
        ),
      )
      assert.lengthOf(yield* a.run(heldOn("mc")), 1)
      yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } }))
      yield* toldOnce(a, b, rbId, rcId)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a crash after the relay notice is held and before B's item is acked tells the sender once after redelivery",
    () =>
      Effect.gen(function* () {
        const ack = failOnce<string>(() => true)

        const { a, b, c, rbId } = yield* threeMachinesLinked({
          b: {
            remoteStore: (store) => ({
              ...store,
              ackOutbox: (remoteId, ids) =>
                ids.length > 0 && ack.gate(remoteId)
                  ? Effect.die("crash before the ack")
                  : store.ackOutbox(remoteId, ids),
            }),
          },
        })

        const ghost = newSessionId()
        yield* b.db.session.linkSessions([{ from: rbId, to: ghost, remote: (yield* c.run(Identity.Service)).id }])
        ack.arm()
        yield* asSession(
          rbId,
          b.project,
        )(b.raw["server.session"]["session.send"]({ params: { id: ghost }, payload: { message: "to nobody" } }))

        yield* untilVirtual(
          Effect.zip(b.run(outboxRows), a.run(heldOn("mb"))),
          ([queued, held]) => !ack.armed() && queued.length === 0 && held.length === 0,
        )
        assert.lengthOf(yield* b.run(notDeliveredTo(rbId, ghost)), 1)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a relayed message mc rejects is dropped with its sender told once why", () =>
    Effect.gen(function* () {
      const { net, b, c, rbId, rcId } = yield* threeMachinesLinked()
      net.rewrite("c-host", { toServer: true, from: '"message":"from an older', to: '"messagE":"from an older' })

      yield* asSession(
        rbId,
        b.project,
      )(
        b.raw["server.session"]["session.send"]({
          params: { id: rcId },
          payload: { message: "from an older release" },
        }),
      )

      const [told] = yield* untilVirtual(b.run(notDeliveredTo(rbId, rcId)), (rows) => rows.length === 1)
      assert.include(told!.content, "mc rejected it: ")
      yield* untilVirtual(b.run(outboxRows), (rows) => rows.length === 0)
      assert.lengthOf(yield* b.run(notDeliveredTo(rbId, rcId)), 1)
      assert.lengthOf(
        (yield* c.run(inboxOf(rcId))).filter((row) => row.content.includes("from an older release")),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a relayed message mc fails on stays queued and reaches mc on a later connection", () =>
    Effect.gen(function* () {
      const defect = { on: true, hits: 0 }

      const { net, a, b, c, rbId, rcId } = yield* threeMachinesLinked({
        c: {
          inboxStore: (store) => ({
            ...store,
            sendOnce: (recipient, message, ...rest) =>
              defect.on && message.includes("relayed")
                ? Effect.suspend(() => {
                    defect.hits += 1

                    return Effect.die("a store constraint")
                  })
                : store.sendOnce(recipient, message, ...rest),
          }),
        },
      })

      yield* asSession(
        rbId,
        b.project,
      )(b.raw["server.session"]["session.send"]({ params: { id: rcId }, payload: { message: "relayed" } }))

      yield* untilVirtual(b.run(outboxRows), (rows) => rows.length === 1 && defect.hits > 0)
      yield* yieldToIo
      assert.lengthOf(yield* b.run(outboxRows), 1)
      defect.on = false
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({})),
        (rows) => rows.find((r) => r.name === "mb")?.state === "unreachable",
      )
      net.route("b-host", b.layout.socket)

      yield* untilVirtual(
        Effect.map(c.run(inboxOf(rcId)), (rows) => rows.filter((row) => row.content.includes("relayed"))),
        (rows) => rows.length === 1,
      )
      yield* untilVirtual(b.run(outboxRows), (rows) => rows.length === 0)
      assert.lengthOf(yield* b.run(notDeliveredTo(rbId, rcId)), 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a relayed send held for mc that mc failed on once is delivered on the next connection", () =>
    Effect.gen(function* () {
      const defect = { armed: false }

      const { net, a, b, c, rbId } = yield* threeMachinesLinked({
        c: {
          inboxStore: (store) => ({
            ...store,
            sendOnce: (recipient, message, ...rest) => {
              if (!defect.armed || !message.includes("from the hub")) return store.sendOnce(recipient, message, ...rest)
              defect.armed = false

              return Effect.die("a store constraint")
            },
          }),
        },
      })

      const local = newSessionId()
      yield* c.db.session.insertSession(
        { ...peerSession, id: local, name: "local", createdAt: 1, lastActive: 1 },
        c.project,
        {},
      )
      yield* b.db.session.linkSessions([{ from: rbId, to: local, remote: (yield* c.run(Identity.Service)).id }])

      const cut = Effect.gen(function* () {
        net.fail("c-host", 255, "connection refused")
        yield* net.cutAll("c-host")
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({})),
          (rows) => rows.find((r) => r.name === "mc")?.state === "unreachable",
        )
      })

      yield* cut
      yield* asSession(
        rbId,
        b.project,
      )(b.raw["server.session"]["session.send"]({ params: { id: local }, payload: { message: "from the hub" } }))
      yield* until(a.run(heldOn("mc")), (rows) => rows.length === 1)
      defect.armed = true
      net.route("c-host", c.layout.socket)
      yield* untilVirtual(a.run(heldOn("mc")), (rows) => !defect.armed && rows.length === 1)

      yield* cut
      net.route("c-host", c.layout.socket)

      yield* untilVirtual(a.run(heldOn("mc")), (rows) => rows.length === 0)
      assert.lengthOf(
        (yield* c.run(inboxOf(local))).filter((row) => row.content.includes("from the hub")),
        1,
      )
      assert.lengthOf(yield* b.run(notDeliveredTo(rbId, local)), 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a send to a machine being removed is not held behind the removal", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const reached = yield* Deferred.make<void>()
      const held = yield* Deferred.make<void>()
      const gated = { on: false, calls: 0 }

      const { net, a, rcId, asEntry } = yield* threeMachinesLinked({
        a: {
          remoteStore: (store) => ({
            ...store,
            machineNamed: (name) =>
              gated.on && name === "mc" && ++gated.calls === 2
                ? Deferred.succeed(entered, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(store.machineNamed(name)),
                  )
                : store.machineNamed(name),
            holdSend: (row) =>
              gated.on
                ? store.holdSend(row).pipe(Effect.tap(() => Deferred.succeed(held, undefined)))
                : store.holdSend(row),
            senderOf: (session) =>
              gated.on
                ? store.senderOf(session).pipe(Effect.tap(() => Deferred.succeed(reached, undefined)))
                : store.senderOf(session),
          }),
        },
      })

      net.fail("c-host", 255, "connection refused")
      yield* net.cutAll("c-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({})),
        (rows) => rows.find((r) => r.name === "mc")?.state === "unreachable",
      )

      const mcRemote = (yield* a.run(Effect.flatMap(RemoteStore.Service, (store) => store.machineNamed("mc"))))!
        .remoteId

      gated.on = true

      const removing = yield* Effect.forkChild(
        a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "mc" } })),
      )

      yield* Deferred.await(entered)

      const sending = yield* Effect.forkChild(
        Effect.exit(
          asEntry(a.raw["server.session"]["session.send"]({ params: { id: rcId }, payload: { message: "late" } })),
        ),
      )

      yield* Deferred.await(reached)

      for (let tick = 0; tick < 50 && !(yield* Deferred.isDone(held)); tick++) yield* yieldToIo
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(removing)
      const sent = yield* Fiber.join(sending)

      assert.isTrue(Exit.isFailure(sent) && String(Cause.squash(sent.cause)).includes("UnknownMachine"))
      assert.lengthOf(yield* a.run(Effect.flatMap(RemoteStore.Service, (store) => store.heldFor(mcRemote))), 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a B-local child cannot relay through the initiator: nothing is queued for it on B or held on A", () =>
    Effect.gen(function* () {
      const { a, b, c, rbId, rcId } = yield* threeMachinesLinked()
      const child = newSessionId()
      const at = Date.now()
      const cId = (yield* c.run(Identity.Service)).id

      yield* b.db.session.insertSession(
        { ...peerSession, id: child, name: "local child", createdAt: at, lastActive: at },
        b.project,
        { parentSessionId: rbId },
      )
      yield* b.db.session.linkSessions([{ from: child, to: rcId, remote: cId }])

      const sent = yield* Effect.exit(
        asSession(
          child,
          b.project,
        )(
          b.raw["server.session"]["session.send"]({ params: { id: rcId }, payload: { message: "from a local child" } }),
        ),
      )

      assert.isTrue(Exit.isFailure(sent) && String(Cause.squash(sent.cause)).includes("nothing was sent"))
      assert.lengthOf(
        (yield* b.run(outboxRows)).filter((row) => row.sessionId === child),
        0,
      )
      assert.lengthOf(yield* a.run(heldOn("mc")), 0)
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
              lastActive: 1,
            },
            b.project,
            { cwd: b.directory, origin: { remote: a.id, project: a.project } },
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

        const asLocal = asSession(local.id, a.project)

        const ambigLink = yield* Effect.flip(
          asEntry(
            a.raw["server.session"]["session.link"]({
              headers: {},
              payload: { spec: EdgeDirected.make({ from: [{ id: local.id }], to: [{ id: "ses_756c38b6" }] }) },
            }),
          ),
        )

        assert.strictEqual(ambigLink._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigLink, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigLink.matches].sort(), [r1Id, r2Id].sort())
          assert.include(ambigLink.message, "retry with more characters of the session id")
        }

        const linked1 = yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({ from: [{ id: local.id }], to: [{ id: "ses_756c38b6101c" }] }),
            },
          }),
        )

        assert.deepStrictEqual(linked1.edges, [{ from: { id: local.id }, to: { id: r1Id, machine: "mb" } }])

        const targets = yield* a.db.session.linkedTargets(local.id)
        assert.deepInclude(targets, { id: r1Id, label: "on mb" })

        yield* asEntry(
          a.raw["server.session"]["session.link"]({
            headers: {},
            payload: {
              spec: EdgeDirected.make({ from: [{ id: local.id }], to: [{ id: "ses_756c38b6202d" }] }),
            },
          }),
        )

        const ambigSend = yield* Effect.flip(
          asLocal(
            a.raw["server.session"]["session.send"]({ params: { id: "ses_756c38b6" }, payload: { message: "ambig" } }),
          ),
        )

        assert.strictEqual(ambigSend._tag, "AmbiguousSession")

        if (Predicate.isTagged(ambigSend, "AmbiguousSession")) {
          assert.deepStrictEqual([...ambigSend.matches].sort(), [r1Id, r2Id].sort())
        }

        const sent = yield* asLocal(
          a.raw["server.session"]["session.send"]({
            params: { id: "ses_756c38b6101c" },
            payload: { message: "resolved-13-chars" },
          }),
        )

        assert.strictEqual(sent.id, r1Id)
        yield* until(b.run(inboxOf(r1Id)), (rows) => rows.some((r) => r.content.includes("resolved-13-chars")))

        const localWithRemote = yield* asEntry(
          a.raw["server.session"]["session.run"]({
            payload: {
              agent: "general",
              prompt: "ran with unqualified remote",
              with: [{ id: "ses_756c38b6202d" }],
              callerEnv: {},
            },
          }),
        )

        const asRun = asSession(localWithRemote.id, a.project)
        yield* asRun(
          a.raw["server.session"]["session.send"]({
            params: { id: "ses_756c38b6202d" },
            payload: { message: "from ran --with" },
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
          { ...peerSession, id: localCollidingId, name: "local-col", createdAt: 1, lastActive: 1 },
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
          { ...peerSession, id: remoteCollidingId, name: "remote-col", createdAt: 1, lastActive: 1 },
          b.project,
          { cwd: b.directory, origin: { remote: a.id, project: a.project } },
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
              payload: { spec: EdgeDirected.make({ from: [{ id: peer.id }], to: [{ id: "ses_756c38b6" }] }) },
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
                with: [{ id: "ses_756c38b6" }],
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
              payload: { spec: EdgeDirected.make({ from: [{ id: peer.id }], to: [{ id: "ses_756c38b6" }] }) },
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
              spec: EdgeDirected.make({ from: [{ id: peer.id }], to: [{ id: "ses_756c38b6202d" }] }),
            },
          }),
        )

        assert.deepStrictEqual(completedRemote.edges, [
          { from: { id: peer.id }, to: { id: remoteCollidingId, machine: "mb" } },
        ])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
