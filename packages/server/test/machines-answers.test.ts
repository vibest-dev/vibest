import { assert, describe, it } from "@effect/vitest"
import { RemoteStore } from "@vibest/core/remote/store"
import { until, untilVirtual } from "@vibest/testkit/fakes"
import { fakeRuns, inboxOf, type Net, onB, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import type { TestOptions } from "@vibest/testkit/session"
import { Effect, Fiber } from "effect"

describe("what B answers to a held send or a waiting session", () => {
  const away = (net: Net, a: Effect.Success<ReturnType<typeof twoMachines>>["a"]) =>
    Effect.gen(function* () {
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "unreachable")
    })

  const sendsOn = (b: Effect.Success<ReturnType<typeof twoMachines>>["b"], id: string) =>
    Effect.map(b.run(inboxOf(onB(id))), (rows) => rows.flatMap((row) => row.content.match(/\bm\d\b/g) ?? []))

  const twoOnMb = (options: { readonly b?: TestOptions } = {}) =>
    Effect.gen(function* () {
      const linked = yield* twoMachines(options)
      const { a, b, asEntry } = linked

      const run = () =>
        asEntry(
          a.raw["server.session"]["session.run"]({
            payload: { agent: "general", machine: "mb", prompt: "x", callerEnv: {} },
          }),
        )

      const x = yield* run()
      const y = yield* run()
      yield* until(b.run(inboxOf(onB(y.id))), (rows) => rows.length === 1)

      return { ...linked, x, y }
    })

  const heldOnA = (a: Effect.Success<ReturnType<typeof twoMachines>>["a"]) =>
    a.run(
      Effect.flatMap(RemoteStore.Service, (store) =>
        Effect.flatMap(store.machineNamed("mb"), (row) =>
          row === undefined ? Effect.succeed([]) : store.heldFor(row.remoteId),
        ),
      ),
    )

  it.effect("a held send B rejects is dropped with its sender told once why, and the sends behind it go on", () =>
    Effect.gen(function* () {
      const { net, a, b, entryId, asEntry, x, y } = yield* twoOnMb()
      yield* away(net, a)

      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: y.id }, payload: { message: "m2" } }))
      net.rewrite("b-host", { toServer: true, from: '"message":"m1"', to: '"messagE":"m1"' })
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, y.id), (sent) => sent.length === 1), ["m2"])

      const told = yield* untilVirtual(
        Effect.map(a.run(inboxOf(entryId)), (rows) => rows.filter((row) => row.content.includes("was not delivered"))),
        (rows) => rows.length >= 1,
      )

      assert.lengthOf(told, 1)
      assert.include(told[0]!.content, `A message to ${x.id} on mb was not delivered: mb rejected it: `)
      assert.include(told[0]!.content, "updating one side (vibest update) may help")
      yield* untilVirtual(heldOnA(a), (held) => held.length === 0)
      assert.deepStrictEqual(yield* sendsOn(b, x.id), [])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a held send to a route B does not have is dropped with its sender told once why", () =>
    Effect.gen(function* () {
      const { net, a, b, entryId, asEntry, x, y } = yield* twoOnMb()
      yield* away(net, a)
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: y.id }, payload: { message: "m2" } }))
      net.rewrite("b-host", { toServer: true, from: `${x.id}/send`, to: `${x.id}/sxnd` })
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, y.id), (sent) => sent.length === 1), ["m2"])

      const told = yield* untilVirtual(
        Effect.map(a.run(inboxOf(entryId)), (rows) => rows.filter((row) => row.content.includes("was not delivered"))),
        (rows) => rows.length >= 1,
      )

      assert.lengthOf(told, 1)
      assert.include(told[0]!.content, `A message to ${x.id} on mb was not delivered: mb rejected it: `)
      yield* untilVirtual(heldOnA(a), (held) => held.length === 0)
      assert.deepStrictEqual(yield* sendsOn(b, x.id), [])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a held send to a B whose release has no session.send stays held and is never asked of B", () =>
    Effect.gen(function* () {
      const { net, a, b, entryId, asEntry, x } = yield* twoOnMb()
      yield* away(net, a)
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      const older = net.rewrite("b-host", { toServer: false, from: '"session.send"', to: '"session.sxnd"' })
      net.route("b-host", b.layout.socket)
      yield* untilVirtual(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) => rows[0]?.state === "connected")

      const direct = yield* asEntry(
        a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m2" } }),
      )

      assert.deepStrictEqual(yield* sendsOn(b, x.id), [])
      assert.deepStrictEqual(
        (yield* heldOnA(a)).map((held) => held.content),
        ["m1", "m2"],
      )
      assert.include(direct.notes?.[0]?.message, `held for mb: an earlier message to ${x.id} is still held`)

      older()
      yield* away(net, a)
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, x.id), (sent) => sent.length === 2), ["m1", "m2"])
      assert.lengthOf(
        (yield* a.run(inboxOf(entryId))).filter((row) => row.content.includes("was not delivered")),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a held send whose answer A cannot read is not reported undelivered and reaches B once", () =>
    Effect.gen(function* () {
      const { net, a, b, entryId, asEntry, x, y } = yield* twoOnMb()
      yield* away(net, a)
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: y.id }, payload: { message: "m2" } }))

      const unreadable = net.rewrite("b-host", {
        toServer: false,
        from: `{"id":"${onB(x.id)}"`,
        to: `{"iD":"${onB(x.id)}"`,
      })

      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, y.id), (sent) => sent.length === 1), ["m2"])
      yield* untilVirtual(heldOnA(a), (held) => held.length === 1 && held[0]!.content === "m1")
      assert.deepStrictEqual(yield* sendsOn(b, x.id), ["m1"])

      unreadable()
      yield* away(net, a)
      net.route("b-host", b.layout.socket)

      yield* untilVirtual(heldOnA(a), (held) => held.length === 0)
      assert.deepStrictEqual(yield* sendsOn(b, x.id), ["m1"])
      assert.lengthOf(
        (yield* a.run(inboxOf(entryId))).filter((row) => row.content.includes("was not delivered")),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a reconcile B fails on holds back no send to mb", () =>
    Effect.gen(function* () {
      const defect = { on: false }

      const { net, a, b, asEntry, x } = yield* twoOnMb({
        b: {
          sessionStore: (store) => ({
            ...store,
            replicasFrom: (remote) => (defect.on ? Effect.die("a store constraint") : store.replicasFrom(remote)),
          }),
        },
      })

      yield* away(net, a)
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      defect.on = true
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, x.id), (sent) => sent.length === 1), ["m1"])

      const direct = yield* asEntry(
        a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m2" } }),
      )

      assert.isUndefined(direct.notes)
      assert.deepStrictEqual(yield* sendsOn(b, x.id), ["m1", "m2"])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("B goes on archiving the sessions A no longer keeps on it after one of them fails", () =>
    Effect.gen(function* () {
      const tried: Array<string> = []

      const { net, a, b, x, y } = yield* twoOnMb({
        b: {
          sessions: (sessions, sessionStore, bus) => {
            const base = fakeRuns([])(sessions, sessionStore, bus)

            return {
              ...base,
              archive: (id, ...rest) => {
                tried.push(id)

                return tried.length === 1 ? Effect.die("a store constraint") : base.archive(id, ...rest)
              },
            }
          },
        },
      })

      yield* away(net, a)
      yield* a.db.session.archive(x.id)
      yield* a.db.session.archive(y.id)
      net.route("b-host", b.layout.socket)

      yield* untilVirtual(
        Effect.sync(() => tried),
        (ids) => ids.length === 2,
      )
      assert.sameMembers(tried, [onB(x.id), onB(y.id)])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a held send B fails on is kept for the next connection, and the sends behind it go on", () =>
    Effect.gen(function* () {
      const defect = { on: true }

      const { net, a, b, entryId, asEntry, x, y } = yield* twoOnMb({
        b: {
          inboxStore: (store) => ({
            ...store,
            sendOnce: (recipient, message, ...rest) =>
              defect.on && message.includes("m1")
                ? Effect.die("a store constraint")
                : store.sendOnce(recipient, message, ...rest),
          }),
        },
      })

      yield* away(net, a)
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m1" } }))
      yield* asEntry(a.raw["server.session"]["session.send"]({ params: { id: y.id }, payload: { message: "m2" } }))
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, y.id), (sent) => sent.length === 1), ["m2"])
      yield* untilVirtual(heldOnA(a), (held) => held.length === 1 && held[0]!.content === "m1")

      const later = yield* asEntry(
        a.raw["server.session"]["session.send"]({ params: { id: x.id }, payload: { message: "m3" } }),
      )

      assert.include(later.notes?.[0]?.message, `held for mb: ${x.id} waits for the next connection: mb failed on it (`)
      defect.on = false
      yield* away(net, a)
      net.route("b-host", b.layout.socket)

      assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, x.id), (sent) => sent.length === 2), ["m1", "m3"])
      assert.lengthOf(
        (yield* a.run(inboxOf(entryId))).filter((row) => row.content.includes("was not delivered")),
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a session mb fails on with a defect stays waiting with its sends held, and holds back nothing else on mb",
    () =>
      Effect.gen(function* () {
        const defect = { on: true }

        const { net, a, b, asEntry } = yield* twoMachines({
          b: {
            sessionStore: (store) => ({
              ...store,
              insertSession: (row, ...rest) =>
                defect.on && row.name === "broken"
                  ? Effect.die("a store constraint")
                  : store.insertSession(row, ...rest),
            }),
          },
        })

        yield* away(net, a)

        const run = (name: string) =>
          asEntry(
            a.raw["server.session"]["session.run"]({
              payload: { agent: "general", machine: "mb", prompt: "x", name, callerEnv: {} },
            }),
          )

        const send = (id: string, message: string) =>
          asEntry(a.raw["server.session"]["session.send"]({ params: { id }, payload: { message } }))

        const broken = yield* run("broken")
        const fine = yield* run("fine")
        net.route("b-host", b.layout.socket)
        yield* untilVirtual(b.run(inboxOf(onB(fine.id))), (rows) => rows.length === 1)

        const toFine = yield* Effect.forkChild(send(fine.id, "m1"))

        assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, fine.id), (sent) => sent.length === 1), ["m1"])
        assert.isUndefined((yield* Fiber.join(toFine)).notes?.find((note) => note.message.startsWith("held for mb")))

        const toBroken = yield* send(broken.id, "m2")

        assert.include(
          toBroken.notes?.[0]?.message,
          `held for mb: ${broken.id} waits for the next connection: mb failed on it (`,
        )
        yield* send(fine.id, "m3")
        assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, fine.id), (sent) => sent.length === 2), ["m1", "m3"])

        const listed = yield* asEntry(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))

        assert.strictEqual(listed.data.find((row) => row.id === broken.id)?.state, "waiting for machine")
        defect.on = false
        yield* away(net, a)
        net.route("b-host", b.layout.socket)
        assert.deepStrictEqual(yield* untilVirtual(sendsOn(b, broken.id), (sent) => sent.length === 1), ["m2"])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
