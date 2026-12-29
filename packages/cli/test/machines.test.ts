import stream from "node:stream"

import { assert, describe, it } from "@effect/vitest"
import {
  A_ENTRY,
  COMMIT,
  failureTag,
  MB,
  MC,
  Net,
  outboxRows,
  peerSession,
  REMOTE,
  remotes,
  repoStack,
  sendersTo,
  ssh,
} from "@vibest/cli/fakes/machines-fakes"
import { servePipe } from "@vibest/cli/fakes/pipe-server"
import { served } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders, connect } from "@vibest/client/client"
import { connectPipe } from "@vibest/client/connect-pipe"
import { stdioSocket } from "@vibest/client/pipe"
import { withHeaders } from "@vibest/client/unix-http"
import { nameProblem, RETRY_FIRST, targetProblem } from "@vibest/core/environment/environments"
import { newUuid } from "@vibest/core/fakes/ids"
import { until, untilVirtual, yieldToIo } from "@vibest/core/fakes/observe"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { peerHeaders } from "@vibest/protocol/protocol"
import { Environment, type OutboxItem, PROMPT_MAX } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER, SESSION_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { controlPath, REMOTE_LINE, sshArgv, wantsLogin } from "@vibest/server/environment/ssh"
import { Cause, Clock, type Context, Duration, Effect, Exit, Fiber, Latch, Layer, Queue, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { services } from "../src/vibestd/platform.bun.ts"

type Stack = Context.Context<Layer.Success<ReturnType<typeof served>>>

const stack = (net: Net) =>
  Effect.gen(function* () {
    const context: Stack = yield* Layer.build(served({ transport: net.transport() }))
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideContext(effect, context)
    const layout = yield* run(Layout)
    const raw = yield* connect(layout.socket)
    const cli = <A, E>(effect: Effect.Effect<A, E>) => withHeaders(effect, cliHeaders())

    const on = <A, E>(environmentId: Environment.Id, effect: Effect.Effect<A, E>) =>
      withHeaders(effect, { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: environmentId })

    const add = (name: Environment.Name, host: string) =>
      cli(raw["server.environment"]["environment.add"]({ payload: { name, target: ssh(host) } }))

    const list = cli(raw["server.environment"]["environment.list"]({})).pipe(Effect.map((page) => page.data))

    return { context, run, layout, raw, cli, on, add, list, id: (yield* run(Identity.Service)).id }
  })

const routedPair = Effect.gen(function* () {
  const net = new Net()
  const a = yield* stack(net)
  const b = yield* stack(net)
  net.route("b-host", b.layout.socket)

  return { net, a, b }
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
      const remote = Environment.Id.make(newUuid())
      const as = <A, E, R>(effect: Effect.Effect<A, E, R>) => withHeaders(effect, peerHeaders(remote))
      assert.strictEqual(
        failureTag(yield* Effect.exit(as(client["server.session"]["session.list"]({ headers: {}, query: {} })))),
        "InvalidCaller",
        "no Hello yet",
      )

      const hello = yield* as(
        client["server.remote"]["remote.hello"]({ payload: { environmentId: remote, name: "mac-mini", callsMe: MB } }),
      )

      assert.deepStrictEqual({ id: hello.environmentId, name: hello.name }, { id: self.id, name: self.name })
      assert.deepStrictEqual(yield* remotes, [{ id: remote, name: "mac-mini" }])
      yield* as(
        client["server.remote"]["remote.hello"]({
          payload: { environmentId: remote, name: "mac-mini-2", callsMe: MB },
        }),
      )
      assert.deepStrictEqual(yield* remotes, [{ id: remote, name: "mac-mini-2" }])

      for (const [method, call] of [
        [
          "session.run",
          client["server.session"]["session.run"]({ payload: { agent: "general", prompt: "x", callerEnv: {} } }),
        ],
        [
          "session.claim",
          client["server.session"]["session.claim"]({
            headers: {},
            payload: { agent: "coordinator", terminal: { id: "t1" } },
          }),
        ],
        ["session.attach", client["server.session"]["session.attach"]({ headers: {}, payload: { callerEnv: {} } })],
        ["debug.heapDump", client["server.debug"]["debug.heapDump"]({ payload: {} })],
        [
          "experimental.agent.restart",
          client["server.agent"]["experimental.agent.restart"]({ payload: { sessionIds: ["ses_x"] } }),
        ],
        ["hook.ready", client["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: {} })],
        ["inbox.take", client["server.inbox"]["inbox.take"]({ payload: {} })],
        [
          "environment.add",
          client["server.environment"]["environment.add"]({ payload: { name: MC, target: ssh("c-host") } }),
        ],
      ] as ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>]>)
        assert.strictEqual(failureTag(yield* Effect.exit(as(call))), "InvalidCaller", method)
      assert.strictEqual(
        failureTag(yield* Effect.exit(as(client["server.server"]["server.stop"]({ payload: { instance: "x" } })))),
        "Forbidden",
        "server.stop is stable and refuses every caller but the user's CLI itself",
      )

      const other = yield* Effect.exit(
        withHeaders(
          client["server.remote"]["remote.hello"]({
            payload: { environmentId: remote, name: "x", callsMe: Environment.Name.make("y") },
          }),
          peerHeaders(newUuid()),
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
        client["server.remote"]["remote.hello"]({
          payload: { environmentId: self.id, name: "me", callsMe: Environment.Name.make("loop") },
        }),
        peerHeaders(self.id),
      )

      assert.strictEqual(hello.environmentId, self.id)
      assert.deepStrictEqual(yield* remotes, [])
    }).pipe(Effect.scoped, Effect.provide(served())),
  )
})

describe("environment add, ls and rm", () => {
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
        const { net, a, b } = yield* routedPair

        const added = yield* a.add(MB, "b-host")

        assert.strictEqual(added.environment.environmentId, b.id)
        assert.strictEqual(added.environment.status, "connected")
        assert.include(net.argv[0]!.join(" "), "BatchMode=yes")

        const [listed] = yield* until(a.list, (rows) => rows[0]?.status === "connected")

        assert.strictEqual(listed!.environmentId, b.id)
        assert.lengthOf(net.argv, 1, "add dials once and keeps that connection")
        assert.deepStrictEqual(yield* b.run(remotes), [{ id: a.id, name: "test-host" }])

        const again = yield* Effect.flip(a.add(Environment.Name.make("mb-again"), "b-host"))

        assert.strictEqual(again._tag, "EnvironmentAlreadyAdded")
        assert.include(again.message, "this is the vibestd already added as mb")
        assert.strictEqual((yield* a.list).length, 1)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("harness ls --environment asks B; a peer cannot forward again; an unknown UUID is refused", () =>
    Effect.gen(function* () {
      const { a, b } = yield* routedPair
      yield* a.add(MB, "b-host")
      const there = yield* b.cli(b.raw["server.harness"]["harness.list"]())
      assert.deepStrictEqual(yield* a.on(b.id, a.raw["server.harness"]["harness.list"]()), there)

      const second = yield* Effect.flip(
        withHeaders(b.raw["server.harness"]["harness.list"](), {
          ...peerHeaders(a.id),
          [ENVIRONMENT_ID_HEADER]: newUuid(),
        }),
      )

      assert.strictEqual(second._tag, "Forbidden")

      const unknown = yield* Effect.flip(
        a.on(Environment.Id.make(newUuid()), a.raw["server.harness"]["harness.list"]()),
      )

      assert.strictEqual(unknown._tag, "EnvironmentNotFound")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("concurrent registrations use the environment ID, even when labels match", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* stack(net)
      const b = yield* stack(net)
      const c = yield* stack(net)
      net.route("b-host", b.layout.socket)
      net.route("b-alias", b.layout.socket)

      const both = yield* Effect.forEach(["b-host", "b-alias"], (host) => Effect.exit(a.add(MB, host)), {
        concurrency: "unbounded",
      })

      assert.deepStrictEqual(both.map(failureTag).sort(), ["EnvironmentAlreadyAdded", "success"])
      const lost = both.find(Exit.isFailure)!
      assert.include(String(Cause.squash(lost.cause)), `this is the vibestd already added as mb (${b.id})`)
      assert.lengthOf(yield* a.list, 1)
      net.route("c-host", c.layout.socket)
      yield* a.add(MB, "c-host")
      assert.sameMembers(
        (yield* a.list).map((row) => row.environmentId),
        [b.id, c.id],
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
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
          const refused = yield* Effect.flip(a.add(Environment.Name.make("m"), target))

          assert.include(refused.message, message, target)
        }

        assert.deepStrictEqual(yield* a.list, [])

        const bad = yield* Effect.flip(a.add(Environment.Name.make("m"), "root:pw@h"))

        assert.include(bad.message, "password")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a cut pipe goes unreachable with the reason and reconnects; connected_at and the peer row follow", () =>
    Effect.gen(function* () {
      const { net, a, b } = yield* routedPair
      yield* a.add(MB, "b-host")

      yield* until(a.list, (r) => r[0]?.status === "connected")

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")

      const down = (yield* until(a.list, (r) => r[0]?.status === "unreachable"))[0]!

      assert.match(down.why ?? "", /closed|refused/)
      net.route("b-host", b.layout.socket)

      yield* untilVirtual(a.list, (r) => r[0]?.status === "connected")

      assert.isAtLeast(net.argv.length, 2)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("output printed before the handshake is named, leaves the environment unreachable, and is retried", () =>
    Effect.gen(function* () {
      const { net, a } = yield* routedPair
      net.banner("b-host", "nvm: node 22 is now in use\n")

      const refused = yield* Effect.flip(a.add(MB, "b-host"))

      assert.include(refused.message, 'printed "nvm: node 22 is now in use\\n" before the vibest handshake')
      assert.include(refused.message, "shell startup files")
      assert.notInclude(refused.message, "older vibest")

      net.banner("b-host", undefined)
      yield* a.add(MB, "b-host")
      net.banner("b-host", "Welcome\n")
      yield* net.cutAll("b-host")

      const down = (yield* untilVirtual(
        a.list,
        (r) => r[0]?.status === "unreachable" && (r[0].why ?? "").includes("Welcome"),
      ))[0]!

      assert.include(down.why ?? "", "shell startup files")
      net.banner("b-host", undefined)

      yield* untilVirtual(a.list, (r) => r[0]?.status === "connected")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "a cut connection is dialed again at once, then retried on herdr-core's ladder: 250 ms doubling to 30 s",
    () =>
      Effect.gen(function* () {
        const { net, a } = yield* routedPair
        yield* a.add(MB, "b-host")
        yield* until(a.list, (r) => r[0]?.status === "connected")
        const refused = (attempt: number) => `ssh: connect to host b-host port 22: Connection refused ${attempt}`
        net.fail("b-host", 255, refused(0))
        yield* net.cutAll("b-host")
        yield* until(a.list, (r) => r[0]?.status === "unreachable")
        let wait = Duration.toMillis(RETRY_FIRST)

        for (let attempt = 1; attempt <= 9; attempt++) {
          const dials = net.argv.length
          net.fail("b-host", 255, refused(attempt))
          yield* TestClock.adjust(wait - 1)
          yield* yieldToIo
          assert.strictEqual(net.argv.length, dials, `no dial before ${wait} ms`)
          yield* TestClock.adjust(1)
          yield* until(a.list, (r) => r[0]?.why?.includes(refused(attempt)) === true)
          assert.strictEqual(net.argv.length, dials + 1, `one dial at ${wait} ms`)
          wait = Math.min(wait * 2, 30_000)
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "ssh refusing the key is needs_login, retried after 2, 5 and then every 10 minutes; environment.connect dials at once",
    () =>
      Effect.gen(function* () {
        const { net, a, b } = yield* routedPair
        yield* a.add(MB, "b-host")
        yield* until(a.list, (r) => r[0]?.status === "connected")
        net.fail("b-host", 255, "user@b-host: Permission denied (publickey,password).")
        yield* net.cutAll("b-host")

        const [login] = yield* until(a.list, (r) => r[0]?.status === "needs_login")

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

        const failed = yield* Effect.flip(a.on(b.id, a.raw["server.harness"]["harness.list"]()))

        assert.include(String(failed), "mb needs a login typed by a person; in a terminal: vibest environment login mb")
        net.route("b-host", b.layout.socket)

        const now = yield* a.cli(
          a.raw["server.environment"]["environment.connect"]({ params: { environmentId: b.id } }),
        )

        assert.strictEqual(now.status, "connected")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "add distinguishes login, missing vibest and unreachable hosts; a saved environment without vibest needs an upgrade",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* stack(net)
        const b = yield* stack(net)

        const add = (target: string) => Effect.flip(a.add(MB, target))

        net.fail("login-host", 255, "u@login-host: Permission denied (publickey).")
        net.fail("bare-host", 127, "vibest is not installed here")
        net.fail("down-host", 255, "ssh: connect to host down-host port 22: Connection refused")
        const login = yield* add("login-host")
        const missing = yield* add("bare-host")
        const down = yield* add("down-host")
        assert.deepStrictEqual(
          [login, missing, down].map((e) => [e._tag, "status" in e ? e.status : undefined]),
          [
            ["EnvironmentUnavailable", "needs_login"],
            ["EnvironmentIncompatible", undefined],
            ["EnvironmentUnavailable", "unreachable"],
          ],
        )
        assert.include(
          missing.message,
          "vibest is not installed on mb; vibest environment add mb --ssh bare-host --install installs this version there",
        )

        net.route("b-host", b.layout.socket)
        yield* a.add(MB, "b-host")
        net.fail("b-host", 127, "vibest is not installed here")
        yield* net.cutAll("b-host")

        const [gone] = yield* until(a.list, (r) => r[0]?.status === "needs_upgrade")

        assert.strictEqual(gone!.why, "vibest is not installed on mb; run vibest environment upgrade mb")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "a call while the line is being dialed waits for it up to 30 s, then fails as still connecting; a load reading only 3 s",
    () =>
      Effect.gen(function* () {
        const clock = yield* Clock.Clock
        const dialArmed = yield* Latch.make()
        const loadArmed = yield* Latch.make()

        const sleep = (duration: Duration.Duration) => {
          const ms = Duration.toMillis(duration)

          if (ms !== 30_000 && ms !== 3000) return clock.sleep(duration)

          return Effect.forkChild(clock.sleep(duration), { startImmediately: true }).pipe(
            Effect.tap(ms === 3000 ? loadArmed.open : dialArmed.open),
            Effect.flatMap(Fiber.join),
          )
        }

        const { net, a, b } = yield* Effect.provideService(routedPair, Clock.Clock, { ...clock, sleep })
        yield* a.add(MB, "b-host")
        const connected = until(a.list, (r) => r[0]?.status === "connected")
        const harnesses = a.on(b.id, a.raw["server.harness"]["harness.list"]())
        const reading = a.on(b.id, a.raw["server.environment"]["experimental.environment.load"]({}))

        const cut = Effect.gen(function* () {
          yield* net.cutAll("b-host")
          yield* until(a.list, (r) => r[0]?.status === "connecting")
          yield* dialArmed.close
          yield* loadArmed.close
        })

        yield* connected
        let release = net.gate("b-host")
        yield* Effect.addFinalizer(() => release.pipe(Effect.andThen(connected), Effect.orDie))
        yield* cut
        const waiting = yield* Effect.forkChild(harnesses)
        yield* dialArmed.await
        yield* TestClock.adjust("10 seconds")
        assert.strictEqual((yield* a.list)[0]?.status, "connecting")
        assert.isUndefined(waiting.pollUnsafe(), "the call waits while mb is dialed")
        yield* release
        assert.isArray((yield* Fiber.join(waiting)).data, "the call goes through once mb connected")

        release = net.gate("b-host")
        yield* cut
        const late = yield* Effect.forkChild(Effect.flip(harnesses))
        yield* dialArmed.await
        const load = yield* Effect.forkChild(Effect.flip(reading))
        yield* loadArmed.await
        yield* TestClock.adjust("3 seconds")
        const message = String(yield* Fiber.join(load))
        assert.include(message, `${MB} did not answer in 3 s`, "the load request waits 3 s, not the full dial timeout")
        yield* TestClock.adjust("26 seconds")
        assert.strictEqual((yield* a.list)[0]?.status, "connecting")
        assert.isUndefined(late.pollUnsafe(), "no failure before 30 s")
        yield* TestClock.adjust("1 second")
        assert.include(String(yield* Fiber.join(late)), `still connecting to ${MB}`)
      }).pipe(Effect.scoped, Effect.provide(services)),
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
        yield* a.add(MB, "b-host")
        yield* until(a.list, (r) => r[0]?.status === "connected")
        net.route("b-host", c.layout.socket)
        yield* net.cutAll("b-host")

        const different = (yield* untilVirtual(
          a.list,
          (r) => r[0]?.status === "unreachable" && (r[0].why ?? "").includes("a different vibestd"),
        ))[0]!

        assert.strictEqual(different.why, `a different vibestd answers there (${c.id.slice(0, 8)})`)
        assert.strictEqual(different.environmentId, b.id)
        const dials = net.argv.length
        yield* TestClock.adjust("10 minutes")
        yield* yieldToIo
        assert.isAbove(net.argv.length, dials, "retried")
        yield* a.cli(a.raw["server.environment"]["environment.remove"]({ params: { environmentId: b.id } }))

        const readded = yield* a.add(MB, "b-host")

        assert.strictEqual(readded.environment.environmentId, c.id)
        yield* until(a.list, (r) => r[0]?.status === "connected" && r[0].environmentId === c.id)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

const peerB = repoStack()

const finish = (db: { readonly inbox: InboxStore.Interface }, session: string, message: string) =>
  db.inbox.insertInbox({ sessionId: session, text: message })

describe("another environment's vibestd runs agents here", () => {
  it.effect("remote.run refuses an agent unknown to environment B before creating a session", () =>
    Effect.gen(function* () {
      const b = yield* repoStack(undefined, { sessions: (sessions) => sessions })
      const call = yield* b.as(newUuid(), "aproj")

      const refused = yield* Effect.flip(
        call(
          b.raw["server.remote"]["remote.run"]({
            payload: {
              agent: "nosuch",
              title: "x",
              start: { repository: REMOTE, commit: COMMIT },
              prompt: "x",
              requestId: newUuid(),
            },
          }),
        ),
      )

      assert.include(refused.message, "nosuch")
      assert.deepStrictEqual(
        (yield* call(b.raw["server.session"]["session.list"]({ headers: {}, query: {} }))).data,
        [],
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "remote.run makes a session under B's id with no parent; the same request again finds it; no project or commit is refused clearly",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = Environment.Id.make(newUuid())
        const call = yield* b.as(a, "aproj")
        const request = newUuid()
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
          { data: [], cursor: {}, environments: [] },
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

        assert.include(
          task,
          { type: "session", environmentId: a, sessionId: SessionId.make(A_ENTRY) },
          "the task is from A's root session",
        )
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
                requestId: newUuid(),
              },
            }),
          ),
        )

        assert.include(noCommit.message, `does not have fedcba9`)
        assert.include("action" in noCommit ? noCommit.action : "", `Push it, run git -C ${b.directory} fetch on `)

        const noProject = yield* Effect.flip(
          call(
            b.raw["server.remote"]["remote.run"]({
              payload: {
                agent: "general",
                title: "x",
                start: { repository: "other", commit: COMMIT },
                prompt: "x",
                requestId: newUuid(),
              },
            }),
          ),
        )

        assert.include(noProject.message, "has no checkout of other")
        assert.include("action" in noProject ? noProject.action : "", "Run vibest project clone other --environment ")
        const runsBefore = b.runs.length

        const big = yield* Effect.flip(
          call(
            b.raw["server.remote"]["remote.run"]({
              payload: {
                agent: "general",
                title: "x",
                start: { repository: REMOTE, commit: COMMIT },
                prompt: "é".repeat(PROMPT_MAX / 2 + 1),
                requestId: newUuid(),
              },
            }),
          ),
        )

        assert.include(big.message, "at most 1048576 bytes (1 MiB)")
        assert.lengthOf(b.runs, runsBefore, "nothing was started for it")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a result goes to the outbox, not to B's inbox delivery; the stream sends it and Ack settles it", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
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
          text: item.text,
        },
        { session, recipient: A_ENTRY, type: "notice", text: "General Agent completed" },
      )
      assert.lengthOf(yield* b.run(outboxRows), 1)
      yield* call(b.raw["server.remote"]["remote.ack"]({ payload: { itemIds: [item.itemId] } }))
      assert.deepStrictEqual(yield* b.run(outboxRows), [])
      const big = `${"é".repeat(1024 * 1024)}end`
      yield* finish(b.db, session, big)
      assert.strictEqual((yield* Queue.take(items)).text, big)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a reconnect sends what was not acknowledged, in order", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const call = yield* b.as(newUuid(), "aproj")
      const { sessionId: session } = yield* b.start(call)
      yield* finish(b.db, session, "one")
      yield* b.db.inbox.insertInbox({ sessionId: session, text: "two" })
      const first = yield* call.outbox.pipe(Stream.take(2), Stream.runCollect)
      assert.deepStrictEqual(
        first.map((i) => [i.type, i.text]),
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
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("two peers: each gets only its own rows and cannot see or reach the other's session", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a1 = yield* b.as(newUuid(), "p1")
      const a2 = yield* b.as(newUuid(), "p2")
      const { sessionId: session } = yield* b.start(a1)
      yield* finish(b.db, session, "for a1")
      const list = b.raw["server.session"]["session.list"]({ headers: {}, query: {} })
      assert.deepStrictEqual(
        (yield* a1(list)).data.map((r) => r.sessionId),
        [session],
      )
      assert.deepStrictEqual(yield* a2(list), { data: [], cursor: {}, environments: [] })

      const get = b.raw["server.session"]["session.get"]({ params: { sessionId: session } })

      for (const call of [
        get,
        b.raw["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: session },
          payload: { text: "x" },
        }),
        b.raw["server.session"]["session.read"]({ params: { sessionId: session }, query: {} }),
        b.raw["server.session"]["session.interrupt"]({ params: { sessionId: session } }),
        b.raw["server.session"]["session.archive"]({ params: { sessionId: session }, payload: {} }),
      ] as ReadonlyArray<Effect.Effect<unknown, unknown>>)
        assert.strictEqual(failureTag(yield* Effect.exit(a2(call))), "SessionNotFound")
      const sameProjectOtherPeer = yield* b.as(newUuid(), "p1")
      assert.strictEqual(failureTag(yield* Effect.exit(sameProjectOtherPeer(get))), "SessionNotFound")

      const { sessionId: other } = yield* b.start(a2)
      yield* finish(b.db, other, "for a2")
      yield* finish(b.db, session, "again for a1")
      yield* finish(b.db, other, "again for a2")

      const messages = (peer: typeof a1) =>
        peer.outbox.pipe(
          Stream.take(2),
          Stream.map((item) => item.text),
          Stream.runCollect,
        )

      assert.deepStrictEqual(yield* messages(a2), ["for a2", "again for a2"])
      assert.deepStrictEqual(yield* messages(a1), ["for a1", "again for a1"])
      assert.strictEqual(
        (yield* a1(b.raw["server.session"]["session.get"]({ params: { sessionId: session.slice(0, 20) } }))).session
          .sessionId,
        session,
      )
      yield* a1(
        b.raw["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: session },
          payload: { text: "again" },
        }),
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a forwarded call with no session id is the user's; a session id that does not parse is refused", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
      const call = yield* b.as(a, "aproj")
      const { sessionId: session } = yield* b.start(call)
      const get = b.raw["server.session"]["session.get"]({ params: { sessionId: session } })
      const garbled = { ...peerHeaders(a, { projectId: "aproj" }), [SESSION_HEADER]: "ses_;;" }
      assert.strictEqual((yield* Effect.flip(withHeaders(get, garbled)))._tag, "InvalidCaller")

      for (const headers of [peerHeaders(a, { projectId: "aproj" }), peerHeaders(a)])
        assert.strictEqual((yield* withHeaders(get, headers)).session.sessionId, session, "the user may reach it")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "a session reaches only what it started on B and its messages carry its environment ID; the user reaches all",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = Environment.Id.make(newUuid())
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
            headers: {},
            params: { sessionId: session },
            payload: { text: "pretending" },
          }),
          b.raw["server.session"]["session.read"]({ params: { sessionId: session }, query: {} }),
          b.raw["server.session"]["session.interrupt"]({ params: { sessionId: session } }),
          b.raw["server.session"]["session.archive"]({ params: { sessionId: session }, payload: {} }),
        ] as ReadonlyArray<Effect.Effect<unknown, unknown>>)
          assert.strictEqual(failureTag(yield* Effect.exit(z(call))), "SessionNotFound")
        yield* b.db.remote.addEnvironment({
          name: Environment.Name.make("my-workstation"),
          target: ssh("a-host"),
          environmentId: a,
        })

        const from = {
          type: "session" as const,
          environmentId: a,
          sessionId: SessionId.make(A_ENTRY),
          agent: "coordinator",
          title: "Plan",
        }

        yield* x(
          b.raw["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: session },
            payload: { text: "from x", actor: from },
          }),
        )
        yield* user(
          b.raw["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: session },
            payload: { text: "from the user" },
          }),
        )

        const sent = yield* b.run(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) =>
              sql<{ content: string }>`SELECT text AS content FROM inbox i WHERE i.sender_type != 'vibest'
                AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = i.recipient_session_id AND s.message_id = i.id)
                ORDER BY i.id`,
          ),
        )

        assert.include(sent[0]!.content, `<session-id>${A_ENTRY}</session-id>`)
        assert.include(sent[0]!.content, `<environment-id>${a}</environment-id>`)
        assert.strictEqual(sent[1]!.content, "from the user")
        assert.deepStrictEqual(yield* b.run(sendersTo(session)), [from, { type: "user" }])
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a forwarded session sends only to what it started and manages the nearest living ones below it", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
      const x = yield* b.as(a, "aproj")
      const { sessionId: session } = yield* b.start(x)
      const grandchild = SessionId.make("ses_cccccccccccccccccccccccccc")
      yield* b.db.session.insertSession(
        { ...peerSession, id: grandchild, name: "grand", createdAt: 1, lastActiveAt: 1 },
        b.project,
        { parentSessionId: SessionId.make(session) },
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            x(
              b.raw["server.session"]["session.send"]({
                headers: {},
                params: { sessionId: grandchild },
                payload: { text: "skipping a level" },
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
                headers: {},
                params: { sessionId: grandchild },
                payload: { text: "still not its child" },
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
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("archive cancels the session's sends and keeps its notices; a peer cannot remove an environment", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const remote = Environment.Id.make(newUuid())
      const call = yield* b.as(remote, "aproj")
      const kept = yield* b.start(call)
      const archived = yield* b.start(call)

      for (const { sessionId } of [kept, archived]) {
        yield* finish(b.db, sessionId, "a notice")
        yield* b.db.remote.sendToRemote(sessionId, remote, A_ENTRY, "a send")
      }

      yield* b.db.session.archive(archived.sessionId)
      assert.deepStrictEqual(
        (yield* b.db.remote.outboxOf(remote)).map((row) => `${row.type} ${row.sessionId}`),
        [`notice ${kept.sessionId}`, `send ${kept.sessionId}`, `notice ${archived.sessionId}`],
      )
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            call(
              b.raw["server.environment"]["environment.remove"]({
                params: { environmentId: Environment.Id.make(newUuid()) },
              }),
            ),
          ),
        ),
        "InvalidCaller",
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
