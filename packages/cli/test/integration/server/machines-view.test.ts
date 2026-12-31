import { assert, describe, it } from "@effect/vitest"
import { entryOn, fakeRuns, MB, Net, repoStack, ssh } from "@vibest/cli/fakes/machines-fakes"
import { PluginHost } from "@vibest/cli/fakes/session"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders, withHeaders } from "@vibest/client/client"
import { until, untilVirtual, yieldToIo } from "@vibest/core/fakes/observe"
import { ENVIRONMENT_TIMEOUT } from "@vibest/core/plugin"
import type { RunInput } from "@vibest/core/session"
import { type Environment, Plugin, Runtime } from "@vibest/plugin/builtin"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { GENERATION, sessionHeaders } from "@vibest/protocol/protocol"
import type { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Effect, Fiber, Stream } from "effect"
import { TestClock } from "effect/testing"

import { fakeRemoteSocket } from "./remote-fixture.ts"

type Side = {
  readonly id: string
  readonly link: Record<string, string>
  readonly mirror: Map<string, string>
  readonly connects: Array<Environment.Info>
  readonly removes: Array<Environment.Info>
  refuse: boolean
  hang: boolean
  login: boolean
  reconnect: boolean
  initial: Runtime.RuntimeStatus
  events?: Runtime.RuntimeEvents
}

const side = (id: string): Side => ({
  id,
  link: { core: `core-${id}` },
  mirror: new Map(),
  connects: [],
  removes: [],
  refuse: false,
  hang: false,
  login: false,
  reconnect: false,
  initial: { status: "online" },
})

const unused = () => Effect.die(new Error("not used in this test"))

const LOGIN = { message: "view here reaches mb as mb: needs_login", fix: "view login mb" }

const coreOf = (event: Environment.Info) => event.runtimes?.find((r) => r.runtime === "view")?.link?.core

const viewPlugin = (s: Side) =>
  Plugin.define({
    id: `view-${s.id}`,
    effect: (ctx) =>
      Effect.gen(function* () {
        const events = yield* Runtime.makeEvents(s.initial)
        s.events = events
        yield* ctx.runtime.transform((editor) =>
          editor.add({
            id: "view",
            open: unused,
            send: unused,
            read: () => Effect.succeed("screen of B"),
            process: unused,
            close: unused,
            events: events.events,
            link: () => Effect.succeed(s.link),
            locate: (peer, sessions) =>
              Effect.sync(() => {
                const name = s.mirror.get(peer.link?.core ?? "")

                return name === undefined
                  ? { missing: true, terminals: new Map() }
                  : {
                      missing: false,
                      as: name,
                      ...(s.login && { note: `${LOGIN.message}; fix: ${LOGIN.fix}` }),
                      terminals: new Map([...sessions.keys()].map((id) => [id, { id: `${name}/${id}` }])),
                    }
              }),
          }),
        )
        yield* ctx.environment.hook(
          "connect.after",
          (event) =>
            Effect.suspend(() => {
              s.connects.push(event)

              if (s.hang) return Effect.never
              const core = coreOf(event)

              if (s.refuse) return Effect.succeed([{ message: "cannot add", fix: "add by hand" }])

              if (core === undefined || s.mirror.has(core)) {
                if (core !== undefined && s.reconnect) s.login = false

                return Effect.void
              }

              s.mirror.set(core, event.name)

              if (s.login) return Effect.succeed([{ ...LOGIN, kept: false as const }])

              return Effect.succeed([{ message: `added ${event.name}` }])
            }),
          { runtime: "view" },
        )
        yield* ctx.environment.hook(
          "remove.after",
          (event) =>
            Effect.sync(() => {
              s.removes.push(event)
              s.mirror.delete(coreOf(event) ?? "")
            }),
          { runtime: "view" },
        )
      }),
  })

const crasher = Plugin.define({
  id: "crasher",
  effect: (ctx) => ctx.environment.hook("remove.after", () => Effect.die(new Error("boom"))),
})

const counting = (seen: Array<string>) =>
  Plugin.define({
    id: "counting",
    effect: (ctx) =>
      ctx.environment.hook("connect.after", (event) => Effect.sync(() => void seen.push(event.name)), {
        runtime: "other",
      }),
  })

const pair = (
  extra: ReadonlyArray<Plugin.Plugin> = [],
  options: { readonly late?: boolean; readonly login?: boolean; readonly bView?: Runtime.RuntimeStatus } = {},
) =>
  Effect.gen(function* () {
    const net = new Net()
    const A = side("a")
    const B = side("b")

    if (options.bView !== undefined) B.initial = options.bView
    A.login = options.login === true
    const ran: Array<RunInput> = []
    const a = yield* repoStack(net, { plugins: [...(options.late ? [] : [viewPlugin(A)]), ...extra] })

    const b = yield* repoStack(net, {
      plugins: [viewPlugin(B)],
      sessions: fakeRuns(ran, (input, id) => (input.runtime === undefined ? "" : `t-${id}`)),
    })

    net.route("b-host", b.layout.socket)

    const added = yield* a.cli(
      a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("b-host") } }),
    )

    yield* until(
      a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
      (rows) => rows[0]?.status === "connected",
    )
    const { asEntry: here, entryId } = yield* entryOn(a)

    const onPeer = <A, E>(effect: Effect.Effect<A, E>) =>
      withHeaders(effect, {
        ...sessionHeaders({ sessionId: entryId, projectId: a.project }),
        [ENVIRONMENT_ID_HEADER]: b.id,
      })

    const runOnB = (runtime = "view") =>
      here(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", environmentId: b.id, prompt: "x", callerEnv: {}, runtime },
        }),
      )

    const listed = (id: string) =>
      Effect.map(here(a.raw["server.session"]["session.list"]({ headers: {}, query: {} })), (r) =>
        r.data.find((row) => row.sessionId === id && row.environmentId === b.id)!,
      )

    return { net, A, B, a, b, added, onPeer, runOnB, listed, ran }
  })

const added = (
  online: () => boolean,
  subscribe: (connected: Stream.Stream<unknown>) => Stream.Stream<unknown, EventDeliveryFailed>,
) =>
  Effect.gen(function* () {
    const net = new Net()
    const A = side("a")
    const a = yield* repoStack(net, { plugins: [viewPlugin(A)] })

    const remote = yield* fakeRemoteSocket({
      generation: GENERATION,
      version: "0.0.2-dev",
      events: true,
      runtimes: () => [
        online()
          ? { runtime: "view", status: "online", link: { core: "core-b" } }
          : { runtime: "view", status: "offline", reason: "connecting" },
      ],
      subscribe: (environmentId) =>
        subscribe(
          Stream.make({
            environmentId,
            eventId: "evt_00000000000aRelayed0000000",
            createdAt: 1000,
            type: "server.connected",
            data: { stream: "remote" },
          }),
        ),
    })

    net.route("b-host", remote.socket)
    yield* a.cli(a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("b-host") } }))

    return { net, A, a }
  })

const listedEnvironments = (a: Effect.Success<ReturnType<typeof repoStack>>) =>
  a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data)))

const seesOnline = (rows: ReadonlyArray<Environment.Info>) =>
  rows[0]?.here?.[0]?.visible === true && rows[0].runtimes?.[0]?.status === "online"

const onlineConnects = (s: Side) =>
  s.connects.filter((event) => event.runtimes?.some((r) => r.runtime === "view" && r.status === "online"))

const runs = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.scoped, Effect.provide(services))

describe("another environment's terminals here", () => {
  it.effect("Environment.Add fires environment.connect.after once with B's runtimes and links; notes come back", () =>
    runs(
      Effect.gen(function* () {
        const { A, b, a, added } = yield* pair()
        assert.lengthOf(A.connects, 1)
        const event = A.connects[0]!
        assert.deepStrictEqual([event.name, event.target, event.environmentId], ["mb", ssh("b-host"), b.id])
        assert.deepStrictEqual(
          event.runtimes?.map((r) => [r.runtime, r.status, r.link]),
          [
            ["herdr", "online", undefined],
            ["view", "online", { core: "core-b" }],
          ],
        )
        assert.deepStrictEqual(added.notes, [
          { message: "mb's herdr agents cannot be shown here; vibest read <id> reads them" },
          { plugin: "view-a", message: "added mb" },
        ])

        const [row] = yield* a.cli(
          a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data)),
        )

        assert.deepStrictEqual(row!.here, [
          {
            runtime: "herdr",
            visible: false,
            note: "mb's herdr agents cannot be shown here; vibest read <id> reads them",
          },
          { runtime: "view", visible: true, as: "mb" },
        ])
        assert.deepStrictEqual(
          row!.runtimes?.map((r) => r.runtime),
          ["herdr", "view"],
        )
        assert.deepStrictEqual(
          row!.notes?.map((n) => [n.plugin, n.message]),
          [["view-a", "added mb"]],
        )
      }),
    ),
  )

  it.effect("a machine that needs a login at connect and is connected later: its note goes, and clients are told", () =>
    runs(
      Effect.gen(function* () {
        const { A, a, added } = yield* pair([], { login: true })
        const view = (row: Environment.Info | undefined) => row?.here?.find((r) => r.runtime === "view")
        assert.deepInclude(added.notes, { plugin: "view-a", ...LOGIN })
        assert.deepStrictEqual(view((yield* listedEnvironments(a))[0]), {
          runtime: "view",
          visible: false,
          as: "mb",
          note: `${LOGIN.message}; fix: ${LOGIN.fix}`,
        })

        const seen: Array<EventStream.Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )
        yield* until(
          Effect.sync(() => seen),
          (events) => events.some((event) => event.type === "server.connected"),
        )

        A.login = false
        const [row] = yield* listedEnvironments(a)
        assert.deepStrictEqual(view(row), { runtime: "view", visible: true, as: "mb" })
        assert.deepStrictEqual(row!.notes, [])

        yield* A.events!.publish({ type: "mirrors" })

        const told = yield* until(
          Effect.sync(() =>
            seen.flatMap((event) => (event.type === "environment.updated" ? [view(event.data.environment)] : [])),
          ),
          (rows) => rows.at(-1) !== undefined,
        )

        assert.deepStrictEqual(told.at(-1), { runtime: "view", visible: true, as: "mb" })
      }),
    ),
  )

  it.effect(
    "environment.connect on an already connected peer fires connect.after only for a down runtime and is a plain read once well",
    () =>
      runs(
        Effect.gen(function* () {
          const otherSeen: Array<string> = []
          const { net, A, a, b } = yield* pair([counting(otherSeen)], { login: true })
          const view = (row: Environment.Info | undefined) => row?.here?.find((r) => r.runtime === "view")
          assert.lengthOf(A.connects, 1)
          assert.deepStrictEqual(otherSeen, ["mb"])
          assert.strictEqual(view((yield* listedEnvironments(a))[0])?.visible, false)

          const seen: Array<EventStream.Item> = []
          yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
            Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
            Effect.forkScoped,
          )
          yield* until(
            Effect.sync(() => seen),
            (events) => events.some((event) => event.type === "server.connected"),
          )

          const dials = net.argv.length
          A.reconnect = true

          const now = yield* a.cli(
            a.raw["server.environment"]["environment.connect"]({ params: { environmentId: b.id } }),
          )

          assert.strictEqual(net.argv.length, dials)
          assert.lengthOf(A.connects, 2)
          assert.deepStrictEqual(otherSeen, ["mb"])
          assert.deepStrictEqual(view(now), { runtime: "view", visible: true, as: "mb" })

          const updates = () =>
            seen.flatMap((event) => (event.type === "environment.updated" ? [view(event.data.environment)] : []))

          const told = yield* until(Effect.sync(updates), (rows) => rows.at(-1)?.visible === true)
          assert.deepStrictEqual(told.at(-1), { runtime: "view", visible: true, as: "mb" })

          const again = yield* a.cli(
            a.raw["server.environment"]["environment.connect"]({ params: { environmentId: b.id } }),
          )

          assert.strictEqual(net.argv.length, dials)
          assert.lengthOf(A.connects, 2)
          assert.deepStrictEqual(view(again), { runtime: "view", visible: true, as: "mb" })
          assert.lengthOf(updates(), told.length)
        }),
      ),
  )

  it.effect("B's runtime going online and offline reaches A's environment ls and terminal projection (I-421)", () =>
    runs(
      Effect.gen(function* () {
        const { A, B, a, b, runOnB, listed } = yield* pair([], {
          bView: { status: "offline", reason: "view is not running" },
        })

        const view = a.cli(a.raw["server.environment"]["environment.list"]({})).pipe(
          Effect.map((page) => ({
            runtime: page.data[0]?.runtimes?.find((r) => r.runtime === "view"),
            here: page.data[0]?.here?.find((r) => r.runtime === "view"),
          })),
        )

        const offline = yield* view
        assert.deepInclude(offline.runtime, { status: "offline", reason: "view is not running" })
        assert.isFalse(offline.here?.visible)
        assert.strictEqual(A.mirror.size, 0)

        yield* B.events!.status({ status: "online" })
        const online = yield* until(view, (seen) => seen.runtime?.status === "online" && seen.here?.visible === true)
        assert.deepStrictEqual(online.runtime?.link, { core: "core-b" })
        assert.strictEqual(online.here?.as, "mb")

        const ran = yield* runOnB()
        assert.deepStrictEqual((yield* listed(ran.sessionId)).terminal, {
          runtime: "view",
          target: { id: `mb/${ran.sessionId}` },
        })

        yield* B.events!.status({ status: "offline", reason: "view stopped" })
        const stopped = yield* until(view, (seen) => seen.runtime?.status === "offline")
        assert.deepInclude(stopped.runtime, { reason: "view stopped" })
        assert.isFalse(stopped.here?.visible)
        assert.deepStrictEqual((yield* listed(ran.sessionId)).terminal, {
          runtime: "view",
          environmentId: b.id,
          target: { id: `t-${ran.sessionId}` },
        })
      }),
    ),
  )

  it.effect("a runtime that comes online after hello and before the status subscription is seen", () =>
    runs(
      Effect.gen(function* () {
        let online = false

        const { A, a, net } = yield* added(
          () => online,
          (connected) =>
            Stream.suspend(() => {
              online = true

              return Stream.concat(connected, Stream.never)
            }),
        )

        yield* until(listedEnvironments(a), seesOnline)
        assert.lengthOf(onlineConnects(A), 1)
        assert.lengthOf(net.argv, 1)
      }),
    ),
  )

  it.effect("a status stream that fails while the line stays up is subscribed again, without a new dial", () =>
    runs(
      Effect.gen(function* () {
        let attempts = 0

        const { A, a, net } = yield* added(
          () => attempts > 1,
          (connected) =>
            Stream.suspend(() => {
              attempts++

              return Stream.concat(
                connected,
                attempts === 1
                  ? Stream.fail(new EventDeliveryFailed({ reason: "lagged", message: "simulated lag on remote" }))
                  : Stream.never,
              )
            }),
        )

        yield* untilVirtual(listedEnvironments(a), seesOnline)
        assert.lengthOf(onlineConnects(A), 1)
        assert.lengthOf(net.argv, 1)
      }),
    ),
  )

  it.effect("the runtime forgot B: List, Get and Read only note it; run --environment calls connect first", () =>
    runs(
      Effect.gen(function* () {
        const { A, a, b, onPeer, runOnB, listed } = yield* pair()
        const ran = yield* runOnB()
        const row = yield* listed(ran.sessionId)
        assert.deepStrictEqual(row.terminal, { runtime: "view", target: { id: `mb/${ran.sessionId}` } })
        assert.lengthOf(A.connects, 1)
        const events = (yield* a.run(FakeRuntime)).events
        const foreign = { id: `${row.terminal!.target["id"]}@/a.sock` }

        const status = onPeer(a.raw["server.session"]["session.status"]({ headers: {} })).pipe(
          Effect.map((all) => all[ran.sessionId]),
        )

        const before = yield* status
        assert.strictEqual(before?.environmentId, b.id)
        yield* events.publish({ type: "status", terminal: foreign, status: "working" })
        yield* events.publish({ type: "exited", terminal: foreign })
        yield* yieldToIo
        assert.deepStrictEqual(yield* status, before, "events for unknown terminals are ignored")
        A.mirror.clear()
        const onB = { runtime: "view", environmentId: b.id, target: { id: `t-${ran.sessionId}` } }
        assert.deepStrictEqual((yield* listed(ran.sessionId)).terminal, onB)

        const got = yield* onPeer(a.raw["server.session"]["session.get"]({ params: { sessionId: ran.sessionId } }))

        const direct = yield* withHeaders(
          a.raw["server.session"]["session.list"]({ headers: {}, query: { allProjects: true } }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id },
        )

        const unseen = yield* onPeer(
          a.raw["server.session"]["session.read"]({ params: { sessionId: ran.sessionId }, query: {} }),
        )

        assert.deepStrictEqual(got.session.terminal, onB)
        assert.deepStrictEqual(direct.data.find((session) => session.sessionId === ran.sessionId)?.terminal, onB)
        assert.strictEqual(unseen.view, "mb's agents are not in view here")
        assert.lengthOf(A.connects, 1, "reads do not repair")
        const again = yield* runOnB()
        assert.isUndefined(again.notes)
        assert.lengthOf(A.connects, 2)
        assert.strictEqual(A.mirror.get("core-b"), "mb")
        assert.deepStrictEqual((yield* listed(ran.sessionId)).terminal, row.terminal)
        const other = yield* runOnB("herdr")
        const plain = yield* listed(other.sessionId)
        assert.deepStrictEqual(plain.terminal, {
          runtime: "herdr",
          environmentId: b.id,
          target: { id: `t-${other.sessionId}` },
        })

        const shown = yield* onPeer(
          a.raw["server.session"]["session.read"]({ params: { sessionId: ran.sessionId }, query: {} }),
        )

        assert.deepStrictEqual(shown.terminal, row.terminal)
      }),
    ),
  )

  it.effect("a hook that hangs: List, Get and environment ls return at once, beside a run that waits on it", () =>
    runs(
      Effect.gen(function* () {
        const { A, a, onPeer, runOnB, listed } = yield* pair()
        const ran = yield* runOnB()
        A.hang = true
        A.mirror.clear()
        assert.strictEqual((yield* listed(ran.sessionId)).terminal?.runtime, "view")
        assert.lengthOf(A.connects, 1, "a read fires no hook")
        const run = yield* Effect.forkChild(runOnB())
        yield* until(
          Effect.sync(() => A.connects.length),
          (n) => n === 2,
        )
        yield* listed(ran.sessionId)
        yield* onPeer(a.raw["server.session"]["session.get"]({ params: { sessionId: ran.sessionId } }))
        yield* a.cli(a.raw["server.environment"]["environment.list"]({}))
        assert.lengthOf(A.connects, 2, "reads neither repair nor wait on the run's repair")
        yield* TestClock.adjust(ENVIRONMENT_TIMEOUT)
        yield* Fiber.join(run)
      }),
    ),
  )

  it.effect(
    "a runtime plugin loaded after environment add: connect reaches only hooks for its runtime, with no reconnect; ls then shows the address",
    () =>
      runs(
        Effect.gen(function* () {
          const seen: Array<string> = []
          const { A, a, net, runOnB, listed } = yield* pair([counting(seen)], { late: true })
          assert.deepStrictEqual(seen, ["mb"])
          const ran = yield* runOnB()
          yield* listed(ran.sessionId)
          const dials = net.argv.length
          yield* (yield* a.run(PluginHost)).load([counting(seen), viewPlugin(A)])
          yield* until(
            Effect.sync(() => A.connects.length),
            (n) => n === 1,
          )
          assert.deepStrictEqual(seen, ["mb"], "a hook for another runtime is not called again")
          assert.strictEqual(net.argv.length, dials, "no reconnect")
          assert.deepStrictEqual((yield* listed(ran.sessionId)).terminal, {
            runtime: "view",
            target: { id: `mb/${ran.sessionId}` },
          })
        }),
      ),
  )

  it.effect(
    "a repair that fails: reads show B's target and no repair; run --environment tries and starts; reads show its note",
    () =>
      runs(
        Effect.gen(function* () {
          const { A, b, ran: onBSide, onPeer, a, runOnB, listed } = yield* pair()
          const ran = yield* runOnB()
          A.refuse = true
          A.mirror.clear()
          const row = yield* listed(ran.sessionId)
          assert.deepStrictEqual(row.terminal, {
            runtime: "view",
            environmentId: b.id,
            target: { id: `t-${ran.sessionId}` },
          })
          yield* listed(ran.sessionId)
          assert.lengthOf(A.connects, 1, "reads do not repair")
          const started = yield* runOnB()
          assert.lengthOf(A.connects, 2, "run --environment repairs")
          assert.deepStrictEqual(started.notes, [{ message: "cannot add; fix: add by hand" }])
          assert.lengthOf(onBSide, 2)

          const unseen = yield* onPeer(
            a.raw["server.session"]["session.read"]({ params: { sessionId: ran.sessionId }, query: {} }),
          )

          assert.strictEqual(unseen.view, "cannot add; fix: add by hand")
          assert.lengthOf(A.connects, 2)
        }),
      ),
  )

  it.effect(
    "a reconnect fires connect again and adds nothing; environment remove fires remove; a crash is a note",
    () =>
      runs(
        Effect.gen(function* () {
          const { net, A, a, b } = yield* pair([crasher])
          yield* net.cutAll("b-host")
          yield* untilVirtual(
            Effect.sync(() => A.connects.length),
            (n) => n === 2,
          )
          assert.strictEqual(A.mirror.size, 1)

          const [row] = yield* until(
            a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
            (rows) => rows[0]?.status === "connected",
          )

          assert.deepStrictEqual(row!.notes, [], "the last connect left no note")

          const removed = yield* a.cli(
            a.raw["server.environment"]["environment.remove"]({ params: { environmentId: b.id } }),
          )

          assert.lengthOf(A.removes, 1)
          assert.deepStrictEqual(A.removes[0]!.runtimes?.find((r) => r.runtime === "view")?.link, { core: "core-b" })
          assert.strictEqual(A.mirror.size, 0)
          assert.lengthOf(removed.notes, 1)
          assert.strictEqual(removed.notes[0]!.plugin, "crasher")
          assert.include(removed.notes[0]!.message, "plugin crasher crashed: boom")
          assert.deepStrictEqual(
            yield* a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
            [],
          )
        }),
      ),
  )
})
