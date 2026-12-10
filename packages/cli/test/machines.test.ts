import stream from "node:stream"

import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { connectPipe, stdioSocket } from "@vibest/client/pipe"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionStore } from "@vibest/core/session/store"
import { servePipe } from "@vibest/platform-bun/pipe-server"
import { peerHeaders } from "@vibest/protocol/protocol"
import { MACHINE_HEADER, SESSION_HEADER } from "@vibest/schema/headers"
import { randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { OUTBOX_ITEM_MAX, type OutboxItem, PROMPT_MAX } from "@vibest/schema/machine"
import { RETRY_FIRST } from "@vibest/server/machine/machines"
import { controlPath, nameProblem, REMOTE_LINE, sshArgv, targetProblem, wantsLogin } from "@vibest/server/machine/ssh"
import { runVibest, tempDirectory, until, untilVirtual, yieldToIo } from "@vibest/testkit/fakes"
import {
  A_ENTRY,
  COMMIT,
  failureTag,
  Net,
  outboxRows,
  peerSession,
  REMOTE,
  remotes,
  repoStack,
  sendersTo,
  served,
} from "@vibest/testkit/machines-fakes"
import { Cause, type Context, Duration, Effect, Exit, Fiber, Layer, Option, Queue, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import * as Platform from "#platform"

type Stack = Context.Context<Layer.Success<ReturnType<typeof served>>>

const stack = (net: Net) =>
  Effect.gen(function* () {
    const context: Stack = yield* Layer.build(served({ transport: net.transport() }))
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideContext(effect, context)
    const layout = yield* run(Layout)
    const raw = yield* connect(layout.socket)
    const cli = <A, E>(effect: Effect.Effect<A, E>) => withHeaders(effect, cliHeaders())

    const on = <A, E>(machine: string, effect: Effect.Effect<A, E>) =>
      withHeaders(effect, { ...cliHeaders(), [MACHINE_HEADER]: machine })

    return { context, run, layout, raw, cli, on, id: (yield* run(Identity.Service)).id }
  })

const pipeToSocket = (path: string) =>
  Effect.gen(function* () {
    const c2s = new stream.PassThrough()
    const s2c = new stream.PassThrough()
    yield* servePipe(path, { stdin: c2s, stdout: s2c }).pipe(Effect.ignore, Effect.forkScoped)

    const sock = yield* stdioSocket({
      writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
      readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
    })

    return yield* connectPipe(sock)
  })

describe("the remote caller", () => {
  it.effect("Remote.Hello over a stdin and stdout pipe records the remote; only Hello is allowed before it", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const self = yield* Identity.Service
      const client = yield* pipeToSocket(layout.socket)
      const remote = randomId()
      const as = <A, E, R>(effect: Effect.Effect<A, E, R>) => withHeaders(effect, peerHeaders(remote))
      assert.strictEqual(
        failureTag(yield* Effect.exit(as(client["server.session"]["session.list"]({ headers: {}, query: {} })))),
        "InvalidCaller",
        "no Hello yet",
      )

      const hello = yield* as(
        client["server.remote"]["remote.hello"]({ payload: { machineId: remote, name: "mac-mini", callsMe: "mb" } }),
      )

      assert.deepStrictEqual({ id: hello.machineId, name: hello.name }, { id: self.id, name: self.name })
      assert.deepStrictEqual(yield* remotes, [{ id: remote, name: "mac-mini" }])
      yield* as(
        client["server.remote"]["remote.hello"]({ payload: { machineId: remote, name: "mac-mini-2", callsMe: "mb" } }),
      )
      assert.deepStrictEqual(yield* remotes, [{ id: remote, name: "mac-mini-2" }])

      const answered: Array<string | undefined> = []

      for (const call of [
        client["server.session"]["session.run"]({ payload: { agent: "general", prompt: "x", callerEnv: {} } }),
        client["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "coordinator", fresh: false, terminal: { id: "t1" } },
        }),
        client["server.machine"]["machine.add"]({ payload: { name: "mc", target: "c-host" } }),
      ] as ReadonlyArray<Effect.Effect<unknown, unknown>>)
        answered.push(failureTag(yield* Effect.exit(as(call))))
      assert.deepStrictEqual(answered, ["NoCallingSession", "Forbidden", "InvalidCaller"])
      assert.strictEqual(
        failureTag(yield* Effect.exit(as(client["server.server"]["server.stop"]({ payload: { instance: "x" } })))),
        "Forbidden",
        "server.stop is stable and refuses every caller but the user's CLI itself",
      )

      const other = yield* Effect.exit(
        withHeaders(
          client["server.remote"]["remote.hello"]({ payload: { machineId: remote, name: "x", callsMe: "y" } }),
          peerHeaders(randomId()),
        ),
      )

      assert.strictEqual(failureTag(other), "Forbidden", "Hello names the caller")
    }).pipe(Effect.scoped, Effect.provide(served())),
  )

  it.effect("a Hello from this vibestd's own id records no remote", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const self = yield* Identity.Service
      const client = yield* connect(layout.socket)

      const hello = yield* withHeaders(
        client["server.remote"]["remote.hello"]({ payload: { machineId: self.id, name: "me", callsMe: "loop" } }),
        peerHeaders(self.id),
      )

      assert.strictEqual(hello.machineId, self.id)
      assert.deepStrictEqual(yield* remotes, [])
    }).pipe(Effect.scoped, Effect.provide(served())),
  )

  it.live("vibest connect is the user's: an agent is refused", () =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-home-")
      const run = yield* runVibest(home, { HOME: home, VIBEST_HOME: home, VIBEST_SESSION_ID: randomId() }, ["connect"])
      assert.strictEqual(run.code, 1)
      assert.include(run.stderr, "an agent may not run vibest connect")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

describe("machine add, ls and rm", () => {
  it("ssh argv: the shared login, options, the port as -p, the line last; bad names and targets are refused", () => {
    const options = ["-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"]
    const shared = ["ssh", "-S", "/c", "-o", "ControlMaster=no", ...options]
    assert.deepStrictEqual(sshArgv("root@h", "/c"), [...shared, "root@h", REMOTE_LINE])
    assert.deepStrictEqual(sshArgv("root@h:2222", "/c"), [...shared, "-p", "2222", "root@h", REMOTE_LINE])
    assert.deepStrictEqual(sshArgv("racknerd", "/c"), [...shared, "racknerd", REMOTE_LINE])
    assert.strictEqual(controlPath("/home/.vibest", "root@h:2222"), "/home/.vibest/ssh-635ef4b2315d")
    assert.isTrue(wantsLogin("root@h: Permission denied (publickey,password)."))
    assert.isTrue(wantsLogin("Received disconnect from h: Too many authentication failures"))
    assert.isFalse(wantsLogin("ssh: connect to host h port 22: Connection refused"))

    for (const target of ["root:secret@h", "root@h x", "-oProxyCommand=x", "a\nb", ""])
      assert.isString(targetProblem(target), target)
    assert.isUndefined(targetProblem("root@100.88.65.47"))
    assert.isTrue(["a/b", ".."].every((name) => nameProblem(name) !== undefined))
    assert.isUndefined(nameProblem("rack-nerd_1.b"))
  })

  it.effect(
    "add records B's id and keeps the connection; B records A as a peer; the same B under another name is refused",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)
        net.route("b-host", b.layout.socket)

        const added = yield* a.cli(
          a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }),
        )

        assert.strictEqual(added.machineId, b.id)
        assert.strictEqual(added.vibestd, "test-host")
        assert.include(net.argv[0]!.join(" "), "BatchMode=yes")

        const [listed] = yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "connected",
        )

        assert.strictEqual(listed!.machineId, b.id)
        assert.strictEqual(listed!.vibestd, "test-host")
        assert.lengthOf(net.argv, 1, "add dials once and keeps that connection")
        assert.deepStrictEqual(yield* b.run(remotes), [{ id: a.id, name: "test-host" }])

        const again = yield* Effect.flip(
          a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb-again", target: "b-host" } })),
        )

        assert.strictEqual(again._tag, "MachineAlreadyAdded")
        assert.include(again.message, "this is the vibestd already added as mb")
        assert.strictEqual(
          (yield* a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data)))).length,
          1,
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("harness ls --machine asks B's vibestd; a peer is not passed on; an unknown machine is named", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* stack(net)
      const b = yield* stack(net)
      net.route("b-host", b.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
      const there = yield* b.cli(b.raw["server.harness"]["harness.list"]())
      assert.deepStrictEqual(yield* a.on("mb", a.raw["server.harness"]["harness.list"]()), there)

      const second = yield* Effect.flip(
        withHeaders(b.raw["server.harness"]["harness.list"](), { ...peerHeaders(a.id), [MACHINE_HEADER]: "mc" }),
      )

      assert.strictEqual(second._tag, "Forbidden")

      const unknown = yield* Effect.flip(a.on("nosuch", a.raw["server.harness"]["harness.list"]()))

      assert.strictEqual(unknown._tag, "MachineNotFound")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("two adds of one name at once: one is added, the other fails as MachineFailed", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* stack(net)
      const b = yield* stack(net)
      const c = yield* stack(net)
      net.route("b-host", b.layout.socket)
      net.route("c-host", c.layout.socket)

      const both = yield* Effect.all(
        [
          Effect.exit(a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))),
          Effect.exit(a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "c-host" } }))),
        ],
        { concurrency: "unbounded" },
      )

      assert.deepStrictEqual(both.map(failureTag).sort(), ["MachineFailed", "success"])
      const lost = both.find(Exit.isFailure)!
      assert.include(String(Cause.squash(lost.cause)), "a machine named mb is already added")
      assert.lengthOf(
        yield* a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        1,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "nothing is recorded when ssh fails, when vibest is missing there, or when the target is this vibestd",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        net.route("self", a.layout.socket)
        net.fail("bare", 127, "vibest is not installed here")

        const cases: ReadonlyArray<readonly [string, string]> = [
          ["nowhere", "Could not resolve hostname nowhere"],
          ["bare", "vibest is not installed on m"],
          ["self", "m is this vibestd"],
        ]

        for (const [target, message] of cases) {
          const refused = yield* Effect.flip(
            a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "m", target } })),
          )

          assert.include(refused.message, message, target)
        }

        assert.deepStrictEqual(
          yield* a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          [],
        )

        const bad = yield* Effect.flip(
          a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "m", target: "root:pw@h" } })),
        )

        assert.include(bad.message, "password")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a cut pipe goes unreachable with the reason and reconnects; connected_at and the peer row follow", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* stack(net)
      const b = yield* stack(net)
      net.route("b-host", b.layout.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))

      const first = (yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (r) => r[0]?.status === "connected",
      ))[0]!

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")

      const down = (yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (r) => r[0]?.status === "unreachable",
      ))[0]!

      assert.match(down.why ?? "", /closed|refused/)
      net.route("b-host", b.layout.socket)

      const back = (yield* untilVirtual(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (r) => r[0]?.status === "connected",
      ))[0]!

      assert.isAbove(back.connectedAt, first.connectedAt - 1)
      assert.isAtLeast(net.argv.length, 2)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("output printed before the handshake is named, leaves the machine unreachable, and is retried", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* stack(net)
      const b = yield* stack(net)
      net.route("b-host", b.layout.socket)
      net.banner("b-host", "nvm: node 22 is now in use\n")

      const refused = yield* Effect.flip(
        a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } })),
      )

      assert.include(refused.message, 'printed "nvm: node 22 is now in use\\n" before the vibest handshake')
      assert.include(refused.message, "shell startup files")
      assert.notInclude(refused.message, "older vibest")

      net.banner("b-host", undefined)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
      net.banner("b-host", "Welcome\n")
      yield* net.cutAll("b-host")

      const down = (yield* untilVirtual(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (r) => r[0]?.status === "unreachable" && (r[0].why ?? "").includes("Welcome"),
      ))[0]!

      assert.include(down.why ?? "", "shell startup files")
      net.banner("b-host", undefined)

      yield* untilVirtual(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (r) => r[0]?.status === "connected",
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a cut connection is dialed again at once, then retried on herdr-core's ladder: 250 ms doubling to 30 s",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)
        net.route("b-host", b.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected",
        )
        const refused = (attempt: number) => `ssh: connect to host b-host port 22: Connection refused ${attempt}`
        net.fail("b-host", 255, refused(0))
        yield* net.cutAll("b-host")
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "unreachable",
        )
        let wait = Duration.toMillis(RETRY_FIRST)

        for (let attempt = 1; attempt <= 9; attempt++) {
          const dials = net.argv.length
          net.fail("b-host", 255, refused(attempt))
          yield* TestClock.adjust(wait - 1)
          yield* yieldToIo
          assert.strictEqual(net.argv.length, dials, `no dial before ${wait} ms`)
          yield* TestClock.adjust(1)
          yield* until(
            a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
            (r) => r[0]?.why?.includes(refused(attempt)) === true,
          )
          assert.strictEqual(net.argv.length, dials + 1, `one dial at ${wait} ms`)
          wait = Math.min(wait * 2, 30_000)
        }
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "ssh refusing the key is needs_login, retried after 2, 5 and then every 10 minutes; machine.connect dials at once",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)
        net.route("b-host", b.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected",
        )
        net.fail("b-host", 255, "user@b-host: Permission denied (publickey,password).")
        yield* net.cutAll("b-host")

        const [login] = yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "needs_login",
        )

        assert.strictEqual(login!.why, "b-host wants a login typed by a person (a password or a code)")

        for (const minutes of [2, 5, 10, 10]) {
          const dials = net.argv.length
          yield* TestClock.adjust(`${minutes * 60 - 1} seconds`)
          yield* yieldToIo
          assert.strictEqual(net.argv.length, dials, `no dial before ${minutes} minutes`)
          yield* TestClock.adjust("1 second")
          yield* until(
            Effect.sync(() => net.argv.length),
            (n) => n === dials + 1,
          )
        }

        const failed = yield* Effect.flip(a.on("mb", a.raw["server.harness"]["harness.list"]()))

        assert.include(String(failed), "mb needs a login typed by a person; in a terminal: vibest machine login mb")
        net.route("b-host", b.layout.socket)
        const now = yield* a.cli(a.raw["server.machine"]["machine.connect"]({ params: { machine: "mb" } }))
        assert.strictEqual(now.status, "connected")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "add answers its failure typed by the status the machine would have: needs_login, needs_update (vibest missing), unreachable; a saved machine whose vibest is gone needs an update",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)

        const add = (target: string) =>
          Effect.flip(a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target } })))

        net.fail("login-host", 255, "u@login-host: Permission denied (publickey).")
        net.fail("bare-host", 127, "vibest is not installed here")
        net.fail("down-host", 255, "ssh: connect to host down-host port 22: Connection refused")
        const login = yield* add("login-host")
        const missing = yield* add("bare-host")
        const down = yield* add("down-host")
        assert.deepStrictEqual(
          [login, missing, down].map((e) => [e._tag, "status" in e ? e.status : undefined]),
          [
            ["MachineUnavailable", "needs_login"],
            ["MachineIncompatible", undefined],
            ["MachineUnavailable", "unreachable"],
          ],
        )
        assert.include(
          missing.message,
          "vibest is not installed on mb; vibest machine add --install installs this version there",
        )

        net.route("b-host", b.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        net.fail("b-host", 127, "vibest is not installed here")
        yield* net.cutAll("b-host")

        const [gone] = yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "needs_update",
        )

        assert.strictEqual(gone!.why, "vibest is not installed on mb; run vibest machine upgrade mb")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a call while the line is being dialed waits for it up to 30 s, then fails as still connecting; a load reading only 3 s",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)
        net.route("b-host", b.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected",
        )
        const harnesses = a.on("mb", a.raw["server.harness"]["harness.list"]())

        let release = net.gate("b-host")
        yield* net.cutAll("b-host")
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connecting",
        )
        const waiting = yield* Effect.forkChild(harnesses)
        yield* TestClock.adjust("10 seconds")
        yield* yieldToIo
        assert.isUndefined(waiting.pollUnsafe(), "the call waits while mb is dialed")
        yield* release
        assert.isArray((yield* Fiber.join(waiting)).data, "the call goes through once mb connected")

        release = net.gate("b-host")
        yield* net.cutAll("b-host")
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connecting",
        )
        const late = yield* Effect.forkChild(Effect.flip(harnesses))

        const load = yield* Effect.forkChild(
          Effect.flip(a.cli(a.raw["server.machine"]["machine.load"]({ query: { machine: "mb" } }))),
        )

        yield* yieldToIo
        yield* TestClock.adjust("3 seconds")
        assert.include(
          String(yield* Fiber.join(load)),
          "mb did not answer in 3 s",
          "machine ls waits 3 s, not the dial",
        )
        yield* TestClock.adjust("26 seconds")
        yield* yieldToIo
        assert.isUndefined(late.pollUnsafe(), "no failure before 30 s")
        yield* TestClock.adjust("1 second")
        assert.include(String(yield* Fiber.join(late)), "still connecting to mb; try again in a moment")
        yield* release
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected",
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "another vibestd behind the target is unreachable saying so, and A keeps retrying until removed and added again",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)
        const c = yield* stack(net)
        net.route("b-host", b.layout.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }))
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected",
        )
        net.route("b-host", c.layout.socket)
        yield* net.cutAll("b-host")

        const different = (yield* untilVirtual(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "unreachable" && (r[0].why ?? "").includes("a different vibestd"),
        ))[0]!

        assert.strictEqual(different.why, `a different vibestd answers there (${c.id.slice(0, 8)})`)
        assert.strictEqual(different.machineId, b.id)
        const dials = net.argv.length
        yield* TestClock.adjust("10 minutes")
        yield* yieldToIo
        assert.isAbove(net.argv.length, dials, "retried")
        yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { machine: "mb" } }))

        const readded = yield* a.cli(
          a.raw["server.machine"]["machine.add"]({ payload: { name: "mb", target: "b-host" } }),
        )

        assert.strictEqual(readded.machineId, c.id)
        yield* until(
          a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
          (r) => r[0]?.status === "connected" && r[0].machineId === c.id,
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

const peerB = repoStack()

const finish = (
  db: {
    readonly session: SessionStore.Interface
    readonly inbox: InboxStore.Interface
    readonly remote: RemoteStore.Interface
  },
  session: string,
  message: string,
) => db.inbox.insertInbox({ sessionId: session, message })

describe("another machine's vibestd runs agents here", () => {
  it.effect("remote.run for an agent id machine B does not know is refused before any session is made", () =>
    Effect.gen(function* () {
      const b = yield* repoStack(undefined, { sessions: (sessions) => sessions })
      const call = yield* b.as(randomId(), "aproj")

      const refused = yield* Effect.flip(
        call(
          b.raw["server.remote"]["remote.run"]({
            payload: {
              agent: "reviewer",
              title: "x",
              start: { repository: REMOTE, commit: COMMIT },
              prompt: "x",
              requestId: randomId(),
            },
          }),
        ),
      )

      assert.include(refused.message, "reviewer")
      assert.deepStrictEqual(
        (yield* call(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data,
        [],
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "remote.run makes a session under B's id with no parent; the same request again finds it; no project or commit is refused clearly",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = randomId()
        const call = yield* b.as(a, "aproj")
        const request = randomId()
        const ran = yield* b.start(call, request)
        assert.strictEqual(b.runs[0]!.root, b.directory)
        assert.strictEqual(b.runs[0]!.commit, COMMIT)
        assert.strictEqual(b.runs[0]!.projectId, b.project)
        assert.deepStrictEqual(
          (yield* call(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data.map(
            (r) => r.sessionId,
          ),
          [ran.sessionId],
        )
        assert.deepStrictEqual(
          yield* (yield* b.as(a, "other"))(b.raw["server.session"]["session.list"]({ headers: {}, query: {} })),
          { data: [], cursor: {}, machines: [] },
          "another project of A sees none",
        )

        const row = yield* b.run(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) =>
              sql<{
                parent: string | null
                origin: string | null
              }>`SELECT parent_session_id AS parent, origin_session_id AS origin FROM session WHERE id = ${ran.sessionId}`,
          ),
        )

        assert.deepStrictEqual(row, [{ parent: null, origin: A_ENTRY }])

        const [task] = yield* b.run(sendersTo(ran.sessionId, "task"))

        assert.include(task, { type: "session", sessionId: A_ENTRY }, "the task is from A's entry session")
        assert.property(task, "machine")
        assert.strictEqual((yield* b.start(call, request)).sessionId, ran.sessionId, "the same session")
        assert.lengthOf(
          (yield* call(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data,
          1,
          "the same request makes no second session",
        )

        const noCommit = yield* Effect.flip(
          call(
            b.raw["server.remote"]["remote.run"]({
              payload: {
                agent: "general",
                title: "x",
                start: { repository: REMOTE, commit: "fedcba9" },
                prompt: "x",
                requestId: randomId(),
              },
            }),
          ),
        )

        assert.include(noCommit.message, `does not have fedcba9: push it and fetch it there`)

        const noProject = yield* Effect.flip(
          call(
            b.raw["server.remote"]["remote.run"]({
              payload: {
                agent: "general",
                title: "x",
                start: { repository: "other", commit: COMMIT },
                prompt: "x",
                requestId: randomId(),
              },
            }),
          ),
        )

        assert.include(noProject.message, "vibest project add")
        const runsBefore = b.runs.length

        const big = yield* Effect.flip(
          call(
            b.raw["server.remote"]["remote.run"]({
              payload: {
                agent: "general",
                title: "x",
                start: { repository: REMOTE, commit: COMMIT },
                prompt: "é".repeat(PROMPT_MAX / 2 + 1),
                requestId: randomId(),
              },
            }),
          ),
        )

        assert.include(big.message, "at most 1048576 bytes (1 MiB)")
        assert.lengthOf(b.runs, runsBefore, "nothing was started for it")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a result goes to the outbox, not to B's inbox delivery; the stream sends it and Ack settles it", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = randomId()
      const call = yield* b.as(a, "aproj")
      const { sessionId: session } = yield* b.start(call)
      const items = yield* Queue.unbounded<OutboxItem>()
      yield* call.outbox.pipe(
        Stream.runForEach((item) => Queue.offer(items, item)),
        Effect.forkScoped,
      )
      const result = yield* finish(b.db, session, "General Agent completed")
      assert.isUndefined(result, "a forward writes no local delivery row")
      const item = yield* Queue.take(items)
      assert.deepStrictEqual(
        {
          session: item.sessionId,
          recipient: item.recipientSessionId,
          type: item.type,
          content: item.content,
          truncated: item.truncated,
        },
        { session, recipient: A_ENTRY, type: "notice", content: "General Agent completed", truncated: undefined },
      )
      assert.lengthOf(yield* b.run(outboxRows), 1)
      yield* call(b.raw["server.remote"]["remote.ack"]({ payload: { itemIds: [item.itemId] } }))
      assert.deepStrictEqual(yield* b.run(outboxRows), [])
      const big = "é".repeat(OUTBOX_ITEM_MAX)
      yield* finish(b.db, session, big)
      const cut = yield* Queue.take(items)
      assert.isTrue(cut.truncated)
      assert.strictEqual(new TextEncoder().encode(cut.content).length, OUTBOX_ITEM_MAX)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a reconnect sends what was not acknowledged, in order", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const call = yield* b.as(randomId(), "aproj")
      const { sessionId: session } = yield* b.start(call)
      yield* finish(b.db, session, "one")
      yield* b.db.inbox.insertInbox({ sessionId: session, message: "two" })
      const first = yield* call.outbox.pipe(Stream.take(2), Stream.runCollect)
      assert.deepStrictEqual(
        first.map((i) => [i.type, i.content]),
        [
          ["notice", "one"],
          ["notice", "two"],
        ],
      )
      yield* call(b.raw["server.remote"]["remote.ack"]({ payload: { itemIds: [first[0]!.itemId] } }))
      const again = yield* call.outbox.pipe(Stream.take(1), Stream.runCollect)
      assert.deepStrictEqual(
        again.map((i) => i.itemId),
        [first[1]!.itemId],
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("two peers: each gets only its own rows and cannot see or reach the other's session", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a1 = yield* b.as(randomId(), "p1")
      const a2 = yield* b.as(randomId(), "p2")
      const { sessionId: session } = yield* b.start(a1)
      yield* finish(b.db, session, "for a1")
      assert.lengthOf(yield* a1.outbox.pipe(Stream.take(1), Stream.runCollect), 1)
      const waiting = yield* a2.outbox.pipe(Stream.runCollect, Effect.timeoutOption("300 millis"), Effect.forkScoped)
      yield* a2(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
      yield* yieldToIo
      yield* TestClock.adjust("300 millis")
      assert.isTrue(Option.isNone(yield* Fiber.join(waiting)), "a2's stream stays empty")
      assert.deepStrictEqual(
        (yield* a1(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data.map((r) => r.sessionId),
        [session],
      )
      assert.deepStrictEqual(yield* a2(b.raw["server.session"]["session.list"]({ headers: {}, query: {} })), {
        data: [],
        cursor: {},
        machines: [],
      })

      for (const call of [
        b.raw["server.session"]["session.get"]({ params: { sessionId: session } }),
        b.raw["server.session"]["session.send"]({ params: { sessionId: session }, payload: { message: "x" } }),
        b.raw["server.session"]["session.read"]({ params: { sessionId: session }, query: {} }),
        b.raw["server.session"]["session.interrupt"]({ params: { sessionId: session } }),
        b.raw["server.session"]["session.archive"]({ params: { sessionId: session }, payload: {} }),
      ] as ReadonlyArray<Effect.Effect<unknown, unknown>>)
        assert.strictEqual(failureTag(yield* Effect.exit(a2(call))), "SessionNotFound")
      const sameProjectOtherPeer = yield* b.as(randomId(), "p1")
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            sameProjectOtherPeer(b.raw["server.session"]["session.get"]({ params: { sessionId: session } })),
          ),
        ),
        "SessionNotFound",
      )
      assert.strictEqual(
        (yield* a1(b.raw["server.session"]["session.get"]({ params: { sessionId: session.slice(0, 20) } }))).sessionId,
        session,
      )
      yield* a1(
        b.raw["server.session"]["session.send"]({ params: { sessionId: session }, payload: { message: "again" } }),
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded call with no session id is the user's; a session id that does not parse is refused", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = randomId()
      const call = yield* b.as(a, "aproj")
      const { sessionId: session } = yield* b.start(call)
      const get = b.raw["server.session"]["session.get"]({ params: { sessionId: session } })
      const garbled = { ...peerHeaders(a, { projectId: "aproj" }), [SESSION_HEADER]: "ses_;;" }
      assert.strictEqual((yield* Effect.flip(withHeaders(get, garbled)))._tag, "InvalidCaller")

      for (const headers of [peerHeaders(a, { projectId: "aproj" }), peerHeaders(a)])
        assert.strictEqual((yield* withHeaders(get, headers)).sessionId, session, "the user may reach it")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a session reaches only what it started on B and its messages carry its address; the user reaches all",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = randomId()
        const other = "ses_bbbbbbbbbbbbbbbbbbbbbbbbbb"
        const x = yield* b.as(a, "aproj")
        const z = yield* b.as(a, "aproj", other)
        const user = yield* b.as(a, "aproj", "user")
        const { sessionId: session } = yield* b.start(x)
        assert.deepStrictEqual(
          (yield* z(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data.map((r) => r.sessionId),
          [],
        )
        assert.deepStrictEqual(
          (yield* user(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data.map(
            (r) => r.sessionId,
          ),
          [session],
        )

        for (const call of [
          b.raw["server.session"]["session.get"]({ params: { sessionId: session } }),
          b.raw["server.session"]["session.send"]({
            params: { sessionId: session },
            payload: { message: "pretending" },
          }),
          b.raw["server.session"]["session.read"]({ params: { sessionId: session }, query: {} }),
          b.raw["server.session"]["session.interrupt"]({ params: { sessionId: session } }),
          b.raw["server.session"]["session.archive"]({ params: { sessionId: session }, payload: {} }),
        ] as ReadonlyArray<Effect.Effect<unknown, unknown>>)
          assert.strictEqual(failureTag(yield* Effect.exit(z(call))), "SessionNotFound")
        yield* b.db.remote.addMachine({ name: "my-workstation", target: "a-host", machineId: a })
        const from = { type: "session" as const, sessionId: A_ENTRY, agent: "coordinator", title: "Plan" }
        yield* x(
          b.raw["server.session"]["session.send"]({
            params: { sessionId: session },
            payload: { message: "from x", actor: from },
          }),
        )
        yield* user(
          b.raw["server.session"]["session.send"]({
            params: { sessionId: session },
            payload: { message: "from the user" },
          }),
        )

        const sent = yield* b.run(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) =>
              sql<{ content: string }>`SELECT content FROM inbox i WHERE i.sender_type != 'vibest'
                AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = i.recipient_session_id AND s.message_id = i.id)
                ORDER BY i.id`,
          ),
        )

        assert.include(sent[0]!.content, `<session-id>${A_ENTRY}</session-id>`)
        assert.include(sent[0]!.content, "<machine>my-workstation</machine>")
        assert.strictEqual(sent[1]!.content, "from the user")
        assert.deepStrictEqual(yield* b.run(sendersTo(session)), [
          { ...from, machine: "my-workstation" },
          { type: "user" },
        ])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded session sends only to what it started and manages the nearest living ones below it", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = randomId()
      const x = yield* b.as(a, "aproj")
      const { sessionId: session } = yield* b.start(x)
      const grandchild = "ses_cccccccccccccccccccccccccc"
      yield* b.db.session.insertSession(
        { ...peerSession, id: grandchild, name: "grand", createdAt: 1, lastActiveAt: 1 },
        b.project,
        { parentSessionId: session },
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            x(
              b.raw["server.session"]["session.send"]({
                params: { sessionId: grandchild },
                payload: { message: "skipping a level" },
              }),
            ),
          ),
        ),
        "Forbidden",
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(x(b.raw["server.session"]["session.interrupt"]({ params: { sessionId: grandchild } }))),
        ),
        "Forbidden",
        "its parent is alive and manages it",
      )
      yield* b.db.session.archive(session)
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            x(
              b.raw["server.session"]["session.send"]({
                params: { sessionId: grandchild },
                payload: { message: "still not its child" },
              }),
            ),
          ),
        ),
        "Forbidden",
      )
      assert.notStrictEqual(
        failureTag(
          yield* Effect.exit(x(b.raw["server.session"]["session.interrupt"]({ params: { sessionId: grandchild } }))),
        ),
        "Forbidden",
        "the nearest living manager is now the forwarded session",
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("archive drops the session's rows; a peer may not call the machine link's own calls", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const call = yield* b.as(randomId(), "aproj")
      const kept = yield* b.start(call)
      const archived = yield* b.start(call)
      yield* finish(b.db, kept.sessionId, "waiting")
      yield* finish(b.db, archived.sessionId, "archived")
      yield* b.db.session.archive(archived.sessionId)
      assert.deepStrictEqual(
        (yield* b.run(outboxRows)).map((r) => r.sessionId),
        [kept.sessionId],
      )
      assert.strictEqual(
        failureTag(yield* Effect.exit(call(b.raw["server.machine"]["machine.remove"]({ params: { machine: "mc" } })))),
        "InvalidCaller",
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
