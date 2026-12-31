import { assert, describe, it } from "@effect/vitest"
import { type api, HcError, type HcClient, HcTransportError, type Notice } from "@vibest/herdr-core-sdk"
import { type EnvironmentNote, Plugin } from "@vibest/plugin/builtin"
import { environmentHooks } from "@vibest/plugin/testing"
import { Environment } from "@vibest/schema/environment"
import { Data, Deferred, Effect, Fiber, FileSystem, Layer, Path, Queue, Stream } from "effect"
import { TestClock } from "effect/testing"

import { locator, mirror, mirrorEvents } from "../src/machines.ts"
import { HcConnector, make } from "../src/terminal-runtime.ts"

type Row = api.MachineView

const Notices = Data.taggedEnum<Notice>()

const START = Effect.succeed("hc server start")

const locate = (
  hc: Parameters<typeof locator>[0],
  ...[remote, sessions, startFix]: [...Parameters<Effect.Success<ReturnType<typeof locator>>["locate"]>, typeof START]
) => Effect.flatMap(locator(hc, startFix), (found) => found.locate(remote, sessions))

const row = (name: string, id: string, extra: Partial<Row> = {}): Row => ({
  host: "b-host",
  id,
  name,
  session: "main",
  state: "connected",
  target: "b-host",
  version: "0.1.19",
  ...extra,
})

const fake = (
  rows: Array<Row>,
  options: {
    offline?: boolean
    addFails?: string
    rmFails?: string
    connect?: (row: Row) => Row
    beforeList?: Effect.Effect<void>
    afterList?: Effect.Effect<void>
  } = {},
) => {
  const calls: Array<[string, unknown]> = []

  const terminals = [
    { address: "mb/t7", labels: { "vibest.session": "s1" } },
    { address: "mb/t8", labels: { "vibest.session": "s2" } },
    { address: "other/t1", labels: { "vibest.session": "s1" } },
    { address: "t3", labels: { "vibest.session": "s1" } },
  ]

  const hc: Pick<HcClient, "call"> = {
    call: ((method: string, params: { readonly name?: string; readonly session?: string; readonly machine?: string }) =>
      Effect.suspend((): Effect.Effect<unknown, HcError | HcTransportError> => {
        calls.push([method, params])

        if (options.offline) return Effect.fail(new HcTransportError({ method, message: "connect ENOENT" }))

        switch (method) {
          case "machine.list":
            return Effect.as(options.beforeList ?? Effect.void, { machines: [...rows] })
          case "machine.add": {
            if (options.addFails)
              return Effect.fail(new HcError({ method, kind: options.addFails, message: options.addFails }))

            if (rows.some((r) => r.name === params.name))
              return Effect.fail(new HcError({ method, kind: "name_taken", message: "name taken" }))
            const added = row(params.name as string, "core-new", { session: params.session as string })
            rows.push(added)

            return Effect.succeed(added)
          }

          case "machine.rm": {
            if (options.rmFails)
              return Effect.fail(new HcError({ method, kind: options.rmFails, message: options.rmFails }))
            const at = rows.findIndex((r) => r.name === params.machine)

            if (at < 0) return Effect.fail(new HcError({ method, kind: "machine_unknown", message: "unknown" }))
            rows.splice(at, 1)

            return Effect.succeed({ removed: [params.machine] })
          }

          case "machine.connect": {
            const at = rows.findIndex((r) => r.name === params.machine)

            if (at < 0) return Effect.fail(new HcError({ method, kind: "machine_unknown", message: "unknown" }))
            const next = options.connect ? options.connect(rows[at]!) : rows[at]!
            rows[at] = next

            return Effect.succeed(next)
          }

          case "terminal.get":
            return Effect.never
          case "terminal.list":
            return Effect.as(options.afterList ?? Effect.void, {
              machines: [...rows],
              hidden_finished: 0,
              terminals: [...terminals],
            })
        }

        return Effect.die(new Error(`unexpected ${method}`))
      })) as HcClient["call"],
  }

  return { hc, calls, rows, terminals, added: () => calls.filter(([m]) => m === "machine.add").length }
}

type Noted = Environment.Info & { readonly noted: Array<EnvironmentNote> }

const noting = (hook: "connect.after" | "remove.after") => (hc: Parameters<typeof mirror>[1], event: Noted) =>
  Effect.gen(function* () {
    const hooks = yield* environmentHooks(
      Plugin.define({ id: "hc-test", effect: (ctx) => mirror(ctx.environment, hc, START, Stream.never) }),
    )

    event.noted.push(...(yield* hooks.fire(hook, event)))
  })

const connect = noting("connect.after")
const remove = noting("remove.after")

const event = (link?: Record<string, string>, extra: Partial<Noted> = {}): Noted => ({
  name: Environment.Name.make("mb"),
  target: { type: "ssh", destination: "b-host" },
  environmentId: Environment.Id.make("00000000-0000-4000-8000-000000000002"),
  runtimes: [{ runtime: "hc", status: "online", ...(link !== undefined && { link }) }],
  status: "connected",
  noted: [],
  ...extra,
})

const linked = { core: "core-new", session: "main" }

describe("hc mirrors vibest's environments", () => {
  it.effect("already_added is done; no hc link adds nothing; an offline hc there is a note", () =>
    Effect.gen(function* () {
      const busy = fake([], { addFails: "already_added" })
      const e = event(linked)
      yield* connect(busy.hc, e)
      assert.deepStrictEqual(e.noted, [])
      const none = fake([])
      yield* connect(none.hc, event(undefined, { runtimes: [{ runtime: "herdr", status: "online" }] }))
      const off = event(undefined, { runtimes: [{ runtime: "hc", status: "offline", reason: "no core" }] })
      yield* connect(none.hc, off)
      assert.strictEqual(none.calls.length, 0)
      assert.deepStrictEqual(off.noted, [{ message: "mb's hc is offline: no core" }])
    }),
  )

  it.effect("name_taken: the same target and session is a stale mirror and is replaced; another row is left", () =>
    Effect.gen(function* () {
      const stale = fake([row("mb", "core-old", { state: "unreachable" })])
      const e = event(linked)
      yield* connect(stale.hc, e)
      assert.deepStrictEqual(
        stale.rows.map((r) => [r.name, r.id]),
        [["mb", "core-new"]],
      )
      assert.strictEqual(e.noted[0]!.message, "hc: mb's core changed (core-old → core-new); replaced")
      const mine = fake([row("mb", "core-user", { target: "elsewhere" })])
      const kept = event(linked)
      yield* connect(mine.hc, kept)
      assert.deepStrictEqual(
        mine.rows.map((r) => r.id),
        ["core-user"],
      )
      assert.strictEqual(kept.noted[0]!.message, "hc here has a machine mb that is another one")
      assert.include(kept.noted[0]!.fix ?? "", "hc machine rm mb")
    }),
  )

  it.effect("hc_missing and an offline core here give notes with fixes; a row not connected says its state", () =>
    Effect.gen(function* () {
      const missing = event(linked)
      yield* connect(fake([], { addFails: "hc_missing" }).hc, missing)
      assert.deepStrictEqual(missing.noted, [
        { message: "hc here: hc_missing", fix: "hc machine add --name mb --session main b-host" },
      ])
      const offline = event(linked)
      yield* connect(fake([], { offline: true }).hc, offline)
      assert.strictEqual(offline.noted[0]!.fix, "hc server start")
      assert.match(offline.noted[0]!.message, /^hc here is offline/)
      const login = event(linked)
      yield* connect(fake([row("mb", "core-new", { state: "needs_login" })]).hc, login)
      assert.deepStrictEqual(login.noted, [
        { message: "hc here reaches mb as mb: needs_login", fix: "hc machine login mb", kept: false },
      ])
      const noSession = event({ core: "core-new", session: "" })
      yield* connect(fake([]).hc, noSession)
      assert.include(noSession.noted[0]!.message, "add it by hand")
    }),
  )

  it.effect(
    "connect dials a row that is not connected once: no note when it answers connected, note stays when it still needs_login",
    () =>
      Effect.gen(function* () {
        const healed = fake([row("mb", "core-new", { state: "needs_login" })], {
          connect: (current) => ({ ...current, state: "connected" }),
        })

        const recovered = event(linked)
        yield* connect(healed.hc, recovered)
        assert.deepStrictEqual(
          healed.calls.filter(([method]) => method === "machine.connect"),
          [["machine.connect", { machine: "mb" }]],
        )
        assert.deepStrictEqual(recovered.noted, [])

        const stuck = fake([row("mb", "core-new", { state: "needs_login" })], {
          connect: (current) => ({ ...current, state: "needs_login" }),
        })

        const stillDown = event(linked)
        yield* connect(stuck.hc, stillDown)
        assert.deepStrictEqual(
          stuck.calls.filter(([method]) => method === "machine.connect"),
          [["machine.connect", { machine: "mb" }]],
        )
        assert.deepStrictEqual(stillDown.noted, [
          { message: "hc here reaches mb as mb: needs_login", fix: "hc machine login mb", kept: false },
        ])
      }),
  )

  it.effect("a machine that needs a login says so only until hc is connected to it, and hc tells when that is", () =>
    Effect.gen(function* () {
      const peer = { environmentName: "mb", target: "b-host", link: linked }
      const f = fake([row("mb", "core-new", { state: "needs_login" })])
      const notices = yield* Queue.unbounded<Notice>()
      const subscriptions: Array<unknown> = []
      const told = yield* Queue.unbounded<unknown>()

      yield* mirrorEvents(
        {
          subscribe: (params) => {
            subscriptions.push(params)

            return Stream.fromQueue(notices)
          },
        },
        Stream.make("online"),
      ).pipe(
        Stream.runForEach((event) => Queue.offer(told, event)),
        Effect.forkScoped({ startImmediately: true }),
      )

      yield* Queue.offer(notices, Notices.Subscribed({ result: { seq: 0, terminals: [] } }))
      assert.deepStrictEqual(yield* Queue.take(told), { type: "mirrors" })
      assert.deepStrictEqual(
        subscriptions,
        [{ docs: ["vibest"] }],
        "hc before 0.1.22 ignores docs and sends terminals too",
      )

      const before = yield* locate(f.hc, peer, new Map(), START)
      assert.strictEqual(before.note, "hc here reaches mb as mb: needs_login; fix: hc machine login mb")

      f.rows.splice(0, 1, row("mb", "core-new"))
      yield* Queue.offer(notices, Notices.Notification({ method: "missed", params: {} }))
      assert.deepStrictEqual(yield* Queue.take(told), { type: "mirrors" })
      assert.isUndefined((yield* locate(f.hc, peer, new Map(), START)).note)
    }).pipe(Effect.scoped),
  )

  it.effect("hc here that is offline when vibest connects says so only until it is back", () =>
    Effect.gen(function* () {
      const peer = { environmentName: "mb", target: "b-host", link: linked }
      const here = { offline: true }
      const f = fake([row("mb", "core-new")], here)
      const e = event(linked)
      yield* connect(f.hc, e)
      assert.lengthOf(e.noted, 1)
      const note = e.noted[0]!
      assert.isFalse(note.kept)

      const before = yield* locate(f.hc, peer, new Map(), START)
      assert.strictEqual(before.note, `${note.message}; fix: ${note.fix}`)

      here.offline = false
      assert.isUndefined((yield* locate(f.hc, peer, new Map(), START)).note)
    }),
  )

  it.effect("remove: by core id under another name; by target without a link; several targets left; gone is done", () =>
    Effect.gen(function* () {
      const byId = fake([row("vps", "core-new"), row("keep", "core-x")])
      yield* remove(byId.hc, event(linked))
      assert.deepStrictEqual(
        byId.rows.map((r) => r.name),
        ["keep"],
      )
      const byTarget = fake([row("mb", "core-1"), row("x", "core-2", { target: "other" })])
      yield* remove(byTarget.hc, event(undefined, { runtimes: [] }))
      assert.deepStrictEqual(
        byTarget.rows.map((r) => r.name),
        ["x"],
      )
      const two = fake([row("a", "core-1"), row("b", "core-2")])
      const several = event(undefined, { runtimes: [] })
      yield* remove(two.hc, several)
      assert.lengthOf(two.rows, 2)
      assert.include(several.noted[0]!.message, "hc here has 2 machines for b-host")
      const gone = event(linked)
      yield* remove(fake([row("mb", "core-new")], { rmFails: "machine_unknown" }).hc, gone)
      assert.deepStrictEqual(gone.noted, [])
      const offline = event(linked)
      yield* remove(fake([], { offline: true }).hc, offline)
      assert.strictEqual(offline.noted[0]!.fix, "hc machine rm mb")
    }),
  )

  const asked = (ids: ReadonlyArray<string>) => new Map(ids.map((id) => [id, { address: `b/${id}` }]))

  it.effect("locate: missing, found by core id under a renamed name, and unreachable with its why", () =>
    Effect.gen(function* () {
      const peer = { environmentName: "mb", target: "b-host", link: linked }
      const none = yield* locate(fake([]).hc, peer, asked(["s1"]), START)
      assert.isTrue(none.missing)
      const found = yield* locate(fake([row("mb", "core-new")]).hc, peer, asked(["s1", "s2", "s9"]), START)
      assert.isFalse(found.missing)
      assert.include(found.note ?? "", "no terminal of that session under mb/")
      assert.strictEqual(found.as, "mb")
      assert.deepStrictEqual(
        [...found.terminals.entries()],
        [
          ["s1", { address: "mb/t7" }],
          ["s2", { address: "mb/t8" }],
        ],
      )

      const down = yield* locate(
        fake([row("mb", "core-new", { state: "unreachable", why: "ssh refused" })]).hc,
        peer,
        asked(["s1"]),
        START,
      )

      assert.isFalse(down.missing)
      assert.strictEqual(down.note, "hc here reaches mb as mb: unreachable (ssh refused)")
      const offline = yield* locate(fake([], { offline: true }).hc, peer, asked(["s1"]), START)
      assert.isFalse(offline.missing)
      assert.include(offline.note ?? "", "fix: hc server start")
    }),
  )

  it.effect("an environment added by code shows once hc has that machine, and is not added until then", () =>
    Effect.gen(function* () {
      const byCode = { environmentName: "mb", target: undefined, link: linked }
      const f = fake([])
      const e = event(linked, { target: { type: "iroh" } })
      yield* connect(f.hc, e)
      assert.include(e.noted[0]?.message, "over SSH only")
      const unseen = yield* locate(f.hc, byCode, asked(["s1"]), START)
      assert.isFalse(unseen.missing)
      assert.include(unseen.note, "over SSH only")
      f.rows.push(row("mb", "core-new"))
      const seen = event(linked, { target: { type: "iroh" } })
      yield* connect(f.hc, seen)
      assert.deepStrictEqual(seen.noted, [])
      const shown = yield* locate(f.hc, byCode, asked(["s1"]), START)
      assert.deepStrictEqual(shown.terminals.get("s1"), { address: "mb/t7" })
      assert.strictEqual(f.added(), 0)
    }),
  )

  it.effect("remove leaves a same-target row alone when B reported runtimes but no hc", () =>
    Effect.gen(function* () {
      const f = fake([row("mine", "core-user")])
      const e = event(undefined, { runtimes: [{ runtime: "herdr", status: "online" }] })
      yield* remove(f.hc, e)
      assert.deepStrictEqual(
        f.rows.map((r) => r.name),
        ["mine"],
      )
      assert.deepStrictEqual(e.noted, [])
      const linkless = fake([row("mb", "core-1")])
      yield* remove(linkless.hc, event(undefined, { runtimes: [{ runtime: "hc", status: "offline" }] }))
      assert.lengthOf(linkless.rows, 0, "an hc entry without a link still falls back to the target")
    }),
  )

  it.effect("a same-target, same-session row that is connected is not replaced", () =>
    Effect.gen(function* () {
      const f = fake([row("mb", "core-other")])
      const e = event(linked)
      yield* connect(f.hc, e)
      assert.deepStrictEqual(
        f.rows.map((r) => r.id),
        ["core-other"],
      )
      assert.strictEqual(e.noted[0]!.message, "hc here has a machine mb that is another one")
    }),
  )

  const mirrorOnce = (hc: Parameters<typeof mirror>[1]) =>
    Effect.gen(function* () {
      const reset = yield* Deferred.make<void>()
      const done = yield* Deferred.make<void>()
      const resets = Stream.fromEffect(Deferred.await(reset)).pipe(Stream.onEnd(Deferred.succeed(done, undefined)))

      const hooks = yield* environmentHooks(
        Plugin.define({ id: "hc-test", effect: (ctx) => mirror(ctx.environment, hc, START, resets) }),
      )

      return { fire: hooks.fire, reset: Deferred.succeed(reset, undefined).pipe(Effect.andThen(Deferred.await(done))) }
    })

  const pauseWrite = (hc: Pick<HcClient, "call">, method: "machine.add" | "machine.rm") =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const pause = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume)))

      const hooks = yield* mirrorOnce({
        call: (op, params) => {
          const run = hc.call(op, params)

          return op === method ? pause.pipe(Effect.andThen(run)) : run
        },
      })

      return { ...hooks, entered: Deferred.await(entered), resume: Deferred.succeed(resume, undefined) }
    })

  const other = {
    name: Environment.Name.make("mc"),
    environmentId: Environment.Id.make("00000000-0000-4000-8000-000000000003"),
    target: { type: "ssh", destination: "c-host" },
  } satisfies Partial<Environment.Info>

  for (const label of ["mc", "mb"]) {
    it.effect(`mirror: after removing ${label}, reset restores only the surviving environment named mb`, () =>
      Effect.gen(function* () {
        const f = fake([])
        const hooks = yield* mirrorOnce(f.hc)
        const b = event(linked)

        const c = event({ core: "core-c", session: "main" }, { ...other, name: Environment.Name.make(label) })
        yield* hooks.fire("connect.after", b)
        yield* hooks.fire("connect.after", c)
        assert.strictEqual(f.added(), 2)
        f.rows.length = 0
        yield* hooks.fire("remove.after", c)
        yield* hooks.reset
        assert.strictEqual(f.added(), 3, "only mb is added back")
        assert.deepStrictEqual(
          f.rows.map((r) => r.name),
          ["mb"],
        )
        assert.deepStrictEqual(f.calls.filter(([method]) => method === "machine.add").at(-1)?.[1], {
          name: "mb",
          target: "b-host",
          session: "main",
        })
      }),
    )
  }

  for (const replaced of ["pending", "in-flight"]) {
    it.effect(`mirror: replacing the ${replaced} peer invalidates its reset snapshot`, () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        let pause = false

        const f = fake([], {
          addFails: "already_added",
          beforeList: Effect.suspend(() => {
            if (!pause) return Effect.void
            pause = false

            return Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume)))
          }),
        })

        const hooks = yield* mirrorOnce(f.hc)

        if (replaced === "pending") yield* hooks.fire("connect.after", event(linked))
        yield* hooks.fire("connect.after", event({ core: "core-c", session: "main" }, other))
        f.calls.length = 0
        pause = true
        const resetting = yield* Effect.forkChild(hooks.reset)
        yield* Deferred.await(entered)
        yield* hooks.fire(
          "connect.after",
          event(
            { core: "replacement", session: "main" },
            {
              ...other,
              target: { type: "ssh", destination: "replacement-host" },
            },
          ),
        )
        yield* Deferred.succeed(resume, undefined)
        yield* Fiber.join(resetting)
        assert.deepStrictEqual(
          f.calls.flatMap(([method, args]) => (method === "machine.add" ? [args] : [])),
          [
            { name: "mc", target: "replacement-host", session: "main" },
            ...(replaced === "pending" ? [{ name: "mb", target: "b-host", session: "main" }] : []),
          ],
        )
      }),
    )
  }

  const remote = { environmentName: "mb", target: "b-host", link: linked }

  it.effect("mirror: a pending reset add cannot resurrect a removed environment", () =>
    Effect.gen(function* () {
      const f = fake([row("mb", linked.core)])
      const hooks = yield* pauseWrite(f.hc, "machine.add")
      const peer = event(linked)
      yield* hooks.fire("connect.after", peer)
      f.rows.length = 0
      const resetting = yield* Effect.forkChild(hooks.reset)
      yield* hooks.entered
      const removing = yield* Effect.forkChild(hooks.fire("remove.after", peer), { startImmediately: true })
      yield* hooks.resume
      yield* Fiber.join(resetting)
      yield* Fiber.join(removing)
      assert.isEmpty(f.rows)
      assert.isTrue((yield* locate(f.hc, remote, asked([]), START)).missing)
    }),
  )

  for (const fail of [false, true]) {
    it.effect(
      `mirror: a peer acquiring the core during a ${fail ? "failed" : "successful"} removal can still locate it`,
      () =>
        Effect.gen(function* () {
          const options: { rmFails?: string } = fail ? { rmFails: "busy" } : {}
          const f = fake([row("mb", linked.core)], options)
          const hooks = yield* pauseWrite(f.hc, "machine.rm")
          const a = event(linked)
          const b = event(linked, { environmentId: other.environmentId })
          yield* hooks.fire("connect.after", a)
          const removing = yield* Effect.forkChild(hooks.fire("remove.after", a))
          yield* hooks.entered
          const connecting = yield* Effect.forkChild(hooks.fire("connect.after", b), { startImmediately: true })
          yield* hooks.resume
          const notes = yield* Fiber.join(removing)
          yield* Fiber.join(connecting)
          assert.deepStrictEqual(notes, fail ? [{ message: "hc here: busy" }] : [])
          assert.deepStrictEqual(f.rows, [row("mb", linked.core)])
          const found = yield* locate(f.hc, remote, asked(["s1"]), START)
          assert.isFalse(found.missing)
          assert.strictEqual(found.as, "mb")
          assert.deepStrictEqual(found.terminals.get("s1"), { address: "mb/t7" })
          delete options.rmFails
          yield* hooks.fire("remove.after", b)
          assert.isEmpty(f.rows)
        }),
    )
  }

  const linkless = event(undefined, { environmentId: other.environmentId, name: other.name, runtimes: [] })

  for (const [kind, second] of [
    ["core", event(linked, other)],
    ["target", linkless],
  ] as const) {
    it.effect(`mirror: removing a shared ${kind} leaves the machine until the last owner is removed`, () =>
      Effect.gen(function* () {
        const f = fake([row("custom", linked.core)])
        const hooks = yield* mirrorOnce(f.hc)
        const first = event(linked)
        yield* hooks.fire("connect.after", first)
        yield* hooks.fire("connect.after", second)
        yield* hooks.fire("remove.after", second)
        assert.deepStrictEqual(f.rows, [row("custom", linked.core)])
        yield* hooks.fire("remove.after", first)
        assert.isEmpty(f.rows)
      }),
    )
  }

  it.effect("mirror: a linkless survivor protects a matching target from removal by core", () =>
    Effect.gen(function* () {
      const f = fake([row("custom", linked.core)])
      const hooks = yield* mirrorOnce(f.hc)
      const first = event(linked)
      yield* hooks.fire("connect.after", first)
      yield* hooks.fire("connect.after", linkless)
      yield* hooks.fire("remove.after", first)
      assert.deepStrictEqual(f.rows, [row("custom", linked.core)])
      yield* hooks.fire("remove.after", linkless)
      assert.isEmpty(f.rows)
    }),
  )

  it.effect("mirror: an ambiguous target still warns without suggesting removal of a shared machine", () =>
    Effect.gen(function* () {
      const f = fake([row("custom", linked.core), row("alternate", "core-c")])
      const hooks = yield* mirrorOnce(f.hc)
      yield* hooks.fire("connect.after", event(linked))
      const notes = yield* hooks.fire("remove.after", linkless)
      assert.lengthOf(f.rows, 2)
      assert.include(notes[0]?.message, "hc here has 2 machines for b-host")
      assert.isUndefined(notes[0]?.fix)
    }),
  )

  it.effect("mirror: known cores on the same target are removed independently", () =>
    Effect.gen(function* () {
      const f = fake([row("custom", linked.core), row("alternate", "core-c")])
      const hooks = yield* mirrorOnce(f.hc)
      const first = event(linked)
      const second = event({ core: "core-c", session: "main" }, { ...other, target: first.target })
      yield* hooks.fire("connect.after", first)
      yield* hooks.fire("connect.after", second)
      yield* hooks.fire("remove.after", first)
      assert.deepStrictEqual(f.rows, [row("alternate", "core-c")])
      yield* hooks.fire("remove.after", second)
      assert.isEmpty(f.rows)
    }),
  )

  it.effect("mirror: name_taken checks who owns the label now, not the row from before machine.add", () =>
    Effect.gen(function* () {
      const current = row("mb", "core-owner", { state: "unreachable" })
      const rows = [current]
      const f = fake(rows, { beforeList: Effect.sync(() => void (rows[0] = current)) })
      const hooks = yield* mirrorOnce(f.hc)
      yield* hooks.fire("connect.after", event({ core: current.id, session: "main" }, other))
      rows[0] = row("mb", "stale", { state: "unreachable" })
      const notes = yield* hooks.fire("connect.after", event(linked))
      assert.deepStrictEqual(f.rows, [current])
      assert.isFalse(f.calls.some(([method]) => method === "machine.rm"))
      assert.isUndefined(notes[0]?.fix)
    }),
  )

  for (const [kind, state, owner] of [
    ["unreachable core", "unreachable", event({ core: "core-old", session: "main" }, other)],
    ["connected core", "connected", event({ core: "core-old", session: "main" }, other)],
    ["unresolved target", "unreachable", linkless],
  ] as const) {
    it.effect(`mirror: name_taken neither evicts nor recommends deleting another peer's ${kind}`, () =>
      Effect.gen(function* () {
        const existing = row("mb", "core-old", { state })
        const f = fake([existing])
        const hooks = yield* mirrorOnce(f.hc)
        yield* hooks.fire("connect.after", owner)
        const notes = yield* hooks.fire("connect.after", event(linked))
        assert.deepStrictEqual(f.rows, [existing])
        assert.isFalse(f.calls.some(([method]) => method === "machine.rm"))
        assert.lengthOf(notes, 1)
        assert.include(notes[0]?.message, "still used by another environment")
        assert.isUndefined(notes[0]?.fix)
      }),
    )
  }

  const followed = (f: ReturnType<typeof fake>) =>
    Effect.gen(function* () {
      const notices = yield* Queue.unbounded<Notice>()

      const client: HcClient = {
        ...f.hc,
        socketPath: "/run/hc.sock",
        hello: Effect.fail(new HcTransportError({ method: "hello", message: "unused" })),
        subscribe: () => Stream.fromQueue(notices),
      }

      const runtime = yield* make({ socket: client.socketPath, ...(yield* locator(client, START)) }).pipe(
        Effect.provideService(HcConnector, { connect: () => Effect.succeed(client) }),
        Effect.provide(Layer.mergeAll(FileSystem.layerNoop({}), Path.layer)),
      )

      const tell = (
        type: string,
        terminal: string,
        data: Partial<api.Foreground> | { readonly status: api.Status } = {},
      ) =>
        Queue.offer(notices, Notices.Event({ event: { type, terminal, seq: 1, data } })).pipe(
          Effect.andThen(Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow)),
        )

      yield* Queue.offer(notices, Notices.Subscribed({ result: { seq: 0, terminals: [] } }))
      yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow)

      return { runtime, tell }
    })

  it.effect(
    "events of other computers ask hc once for all clients, and again only after a terminal there changed",
    () =>
      Effect.gen(function* () {
        const f = fake([row("mb", "core-new")])
        const { runtime, tell } = yield* followed(f)
        const peer = { environmentName: "mb", target: "b-host", link: linked }

        const project = Effect.forEach(
          Array.from({ length: 5 }),
          () =>
            Effect.forEach(Array.from({ length: 20 }), () =>
              Effect.map(runtime.locate!(peer, asked(["s1"])), (found) => found.terminals.get("s1")),
            ),
          { concurrency: "unbounded" },
        )

        const questions = () => f.calls.splice(0).map(([method]) => method)

        questions()
        const shown = yield* project
        assert.lengthOf(shown.flat(), 100)
        assert.isTrue(shown.flat().every((terminal) => terminal?.["address"] === "mb/t7"))
        assert.deepStrictEqual(questions(), ["terminal.list"])

        yield* tell("status", "mb/t7")
        yield* tell("labels", "t3")
        yield* tell("foreground", "t3", { argv: ["zsh"], cwd: "/tmp", name: "zsh", pid: 100 })
        assert.deepStrictEqual(questions(), ["terminal.get"])
        yield* project
        assert.deepStrictEqual(questions(), [])

        for (const [type, address] of [
          ["finished", undefined],
          ["created", "mb/t9"],
          ["labels", "mb/t12"],
        ] as const) {
          f.terminals.splice(
            0,
            f.terminals.length,
            ...(address === undefined ? [] : [{ address, labels: { "vibest.session": "s1" } }]),
          )
          yield* tell(type, address ?? "mb/t7")
          questions()
          const now = yield* project
          assert.isTrue(now.flat().every((terminal) => terminal?.["address"] === address))
          assert.deepStrictEqual(questions(), ["terminal.list"])
        }
      }).pipe(Effect.scoped),
  )

  it.effect("an answer is kept for one second, and not at all while hc is not followed", () =>
    Effect.gen(function* () {
      const f = fake([row("mb", "core-new", { state: "connecting" })])
      const peer = { environmentName: "mb", target: "b-host", link: linked }
      const { locate: find, mirrorsChanged } = yield* locator(f.hc, START)
      yield* mirrorsChanged(true)
      yield* find(peer, asked(["s1"]))
      f.rows.splice(0, 1, row("mb", "core-new"))
      yield* TestClock.adjust("999 millis")
      assert.include((yield* find(peer, asked(["s1"]))).note, "connecting")
      assert.lengthOf(f.calls.splice(0), 1)
      yield* TestClock.adjust("1 millis")
      assert.deepStrictEqual((yield* find(peer, asked(["s1"]))).terminals.get("s1"), { address: "mb/t7" })
      assert.lengthOf(f.calls.splice(0), 1)
      yield* mirrorsChanged(false)
      yield* find(peer, asked(["s1"]))
      yield* find(peer, asked(["s1"]))
      assert.lengthOf(f.calls, 2)
    }),
  )

  it.effect("a terminal that moves or closes while hc answers is shown as it is afterwards", () =>
    Effect.gen(function* () {
      const peer = { environmentName: "mb", target: "b-host", link: linked }

      for (const address of ["mb/t9", undefined]) {
        const answer = yield* Deferred.make<void>()
        const f = fake([row("mb", "core-new")], { afterList: Deferred.await(answer) })
        const { locate: find, mirrorsChanged } = yield* locator(f.hc, START)
        yield* mirrorsChanged(true)

        const waiting = yield* Effect.forkChild(
          Effect.forEach([1, 2, 3], () => find(peer, asked(["s1"])), { concurrency: "unbounded" }),
          { startImmediately: true },
        )

        assert.lengthOf(f.calls, 1)
        f.terminals.splice(
          0,
          f.terminals.length,
          ...(address === undefined ? [] : [{ address, labels: { "vibest.session": "s1" } }]),
        )
        yield* mirrorsChanged(true)
        yield* Deferred.succeed(answer, undefined)

        for (const found of yield* Fiber.join(waiting))
          assert.strictEqual(found.terminals.get("s1")?.["address"], address)
        assert.lengthOf(f.calls, 2)
      }
    }),
  )

  it.effect("an event about a terminal of another machine only drops the kept answer", () =>
    Effect.gen(function* () {
      const f = fake([row("mb", "core-new")])
      const { runtime, tell } = yield* followed(f)
      const seen: Array<unknown> = []
      yield* runtime.events.pipe(
        Stream.filter((e) => e.type !== "runtime"),
        Stream.runForEach((e) => Effect.sync(() => seen.push(e))),
        Effect.forkScoped({ startImmediately: true }),
      )
      const find = runtime.locate!({ environmentName: "mb", target: "b-host", link: linked }, asked(["s1"]))
      yield* find
      f.calls.length = 0
      yield* tell("foreground", "mb/t7", { argv: ["sleep", "5"], cwd: "/tmp", name: "sleep", pid: 101 })
      yield* tell("foreground", "mb/t7", { argv: ["zsh"], cwd: "/tmp", name: "zsh", pid: 100 })
      yield* tell("status", "mb/t7", { status: { state: "working" } })
      yield* find
      assert.isEmpty(f.calls)
      yield* tell("finished", "mb/t7")
      assert.isEmpty(f.calls)
      yield* find
      assert.lengthOf(f.calls, 1)
      yield* tell("status", "t3", { status: { state: "working" } })
      assert.deepStrictEqual(seen, [{ type: "status", terminal: { address: "t3" }, status: "working" }])
    }).pipe(Effect.scoped),
  )
})
