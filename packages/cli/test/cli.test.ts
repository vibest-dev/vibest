import http from "node:http"

import { assert, describe, it } from "@effect/vitest"
import { EdgeChain, EdgeDirected, EdgeMutual } from "@vibest/protocol/schemas"
import { PROTOCOL } from "@vibest/schema/version"
import { runVibest as vibest, tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Path, Schema } from "effect"

import * as Platform from "#platform"

import { VERSION } from "../src/version.ts"

const TIMEOUT = 30_000

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Array<Buffer> = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
  })

const replyJson = (res: http.ServerResponse, body: Schema.Json, status = 200) => {
  const text = JSON.stringify(body)
  res.writeHead(status, { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) })
  res.end(text)
}

describe("vibest CLI without vibestd", () => {
  it.effect(
    "an agent's vibest does not start vibestd: it fails DaemonUnavailable and creates no home",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* tempDirectory("vibest-cli-")
        const vibestHome = path.join(home, "vibest")
        const agent = { VIBEST_AGENT: "general", VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd" }
        const r = yield* vibest(home, { HOME: home, VIBEST_HOME: vibestHome, ...agent }, ["ls"])
        assert.deepStrictEqual([r.code, r.stdout], [1, ""])
        assert.match(r.stderr, /^DaemonUnavailable: vibestd is unreachable on .*; ask the user to check it/)
        assert.isFalse(yield* fs.exists(vibestHome))

        for (const dir of [".claude", ".cursor", ".pi"]) assert.isFalse(yield* fs.exists(path.join(home, dir)), dir)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  const fakeDaemon = (
    capabilities: Record<string, boolean>,
    answer: (n: number) => Schema.JsonObject | undefined,
    load: "silent" | "unknown" = "silent",
  ) =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-requests-")
      const sends: Array<{ id: string; request?: string }> = []

      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://vibest")

        if (req.method === "GET" && url.pathname === "/api/daemon/ping")
          return replyJson(res, { protocol: PROTOCOL, version: VERSION, runtimes: [], capabilities })

        const sendMatch = /^\/api\/session\/([^/]+)\/send$/.exec(url.pathname)

        if (req.method === "POST" && sendMatch !== null) {
          const body = JSON.parse((await readBody(req)) || "{}") as { request?: string }
          sends.push({
            id: decodeURIComponent(sendMatch[1]!),
            ...(body.request !== undefined && { request: body.request }),
          })
          const out = answer(sends.length)

          if (out === undefined) return void res.socket?.destroy()

          return replyJson(res, out)
        }

        if (req.method === "GET" && url.pathname === "/api/machine/load" && load === "unknown")
          return replyJson(res, { error: "NotFound" }, 404)
      })

      yield* Effect.acquireRelease(
        Effect.callback<void>((resume) => void server.listen(`${home}/vibest.sock`, () => resume(Effect.void))),
        () => Effect.sync(() => server.close()),
      )

      const send = vibest(home, { HOME: home, VIBEST_HOME: home }, [
        "send",
        "abcd1234-abcd-4abc-8abc-abcd1234abcd",
        "--",
        "hi",
      ])

      const status = vibest(home, { HOME: home, VIBEST_HOME: home }, ["status"])

      return { sends, send, status }
    })

  const id = "abcd1234-abcd-4abc-8abc-abcd1234abcd"

  it.effect(
    "status prints a running vibestd without its load when the load does not come in time or that vibestd cannot read it",
    () =>
      Effect.gen(function* () {
        for (const [capabilities, load] of [
          [{ load: true }, "silent"],
          [{}, "unknown"],
        ] as const) {
          const d = yield* fakeDaemon(capabilities, () => undefined, load)
          const r = yield* d.status.pipe(Effect.timeout("10 seconds"))
          assert.strictEqual(r.code, 0, `${load}: ${r.stderr}`)
          const status = decodeJson(r.stdout) as { daemon: { status: string; load?: unknown } }
          assert.strictEqual(status.daemon.status, "running", load)
          assert.isUndefined(status.daemon.load, load)
        }
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
  it.effect(
    "send whose connection drops after the request: sent once more with the same request id, the output unchanged",
    () =>
      Effect.gen(function* () {
        const d = yield* fakeDaemon({ requests: true }, (n) => (n === 1 ? undefined : { id }))
        const r = yield* d.send
        assert.strictEqual(r.code, 0, r.stderr)
        assert.deepStrictEqual(decodeJson(r.stdout), { id, queued: true })
        assert.lengthOf(d.sends, 2)
        assert.match(d.sends[0]!.request!, /^[0-9a-f-]{36}$/)
        assert.strictEqual(d.sends[1]!.request, d.sends[0]!.request)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "send to a vibestd without request ids carries none and is not sent again when its connection drops",
    () =>
      Effect.gen(function* () {
        const d = yield* fakeDaemon({ http: true, handoff: true }, (n) => (n === 1 ? undefined : { id }))
        const r = yield* d.send
        assert.strictEqual(r.code, 1, r.stdout)
        assert.lengthOf(d.sends, 1)
        assert.isUndefined(d.sends[0]!.request)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
})

describe("vibest run links and vibest session link/unlink", () => {
  type SpawnCall = {
    harness?: string | null
    prompt?: string
    from?: ReadonlyArray<{ id: string; machine?: string }>
    to?: ReadonlyArray<{ id: string; machine?: string }>
    with?: ReadonlyArray<{ id: string; machine?: string }>
  }

  type LinkCall = { method: "Session.Link" | "Session.Unlink"; spec: unknown }

  const agentEnv = { VIBEST_AGENT: "general", VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd" }
  const spawnedId = "ses_11111111111111111111111111"

  const linkDaemon = () =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-link-cli-")
      const spawns: Array<SpawnCall> = []
      const links: Array<LinkCall> = []

      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://vibest")

        if (req.method === "GET" && url.pathname === "/api/daemon/ping")
          return replyJson(res, {
            protocol: PROTOCOL,
            version: VERSION,
            runtimes: [],
            capabilities: { requests: true },
          })

        if (req.method === "GET" && url.pathname === "/api/harness") return replyJson(res, [])

        if (req.method === "POST" && url.pathname === "/api/session/spawn") {
          const params = JSON.parse((await readBody(req)) || "{}") as SpawnCall
          spawns.push(params)

          return replyJson(res, {
            id: spawnedId,
            harness: params.harness ?? "pi",
            decidedBy: {},
            trace: [],
          })
        }

        if (req.method === "POST" && (url.pathname === "/api/session/link" || url.pathname === "/api/session/unlink")) {
          const body = JSON.parse((await readBody(req)) || "{}") as { spec?: Schema.Json }
          links.push({
            method: url.pathname === "/api/session/link" ? "Session.Link" : "Session.Unlink",
            spec: body.spec ?? null,
          })

          return replyJson(res, { edges: [{ from: { id: "a" }, to: { id: "b" } }] })
        }
      })

      yield* Effect.acquireRelease(
        Effect.callback<void>((resume) => void server.listen(`${home}/vibest.sock`, () => resume(Effect.void))),
        () => Effect.sync(() => server.close()),
      )

      const run = (args: ReadonlyArray<string>, extra: Record<string, string> = agentEnv) =>
        vibest(home, { HOME: home, VIBEST_HOME: home, ...extra }, args)

      return { home, spawns, links, run }
    })

  it.effect(
    "passes repeatable --from, --to, and --with on vibest run",
    () =>
      Effect.gen(function* () {
        const d = yield* linkDaemon()

        const r = yield* d.run([
          "run",
          "--from",
          "aaaa1111",
          "--from",
          "bbbb2222",
          "--to",
          "cccc3333",
          "--with",
          "dddd4444",
          "pi",
          "--",
          "do work",
        ])

        assert.strictEqual(r.code, 0, r.stderr)
        assert.deepStrictEqual(JSON.parse(r.stdout), { id: spawnedId })
        assert.deepInclude(d.spawns[0], {
          harness: "pi",
          prompt: "do work",
          from: [{ id: "aaaa1111" }, { id: "bbbb2222" }],
          to: [{ id: "cccc3333" }],
          with: [{ id: "dddd4444" }],
        })
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "parses vibest session link and unlink for mutual, directed, and chain modes",
    () =>
      Effect.gen(function* () {
        const d = yield* linkDaemon()

        const mutual = yield* d.run(["session", "link", "a", "b", "c"])
        assert.strictEqual(mutual.code, 0, mutual.stderr)
        assert.deepStrictEqual(JSON.parse(mutual.stdout), { edges: [{ from: { id: "a" }, to: { id: "b" } }] })

        const directed = yield* d.run(["session", "link", "a", "b", "--to", "c", "--to", "d"])
        assert.strictEqual(directed.code, 0, directed.stderr)

        const chain = yield* d.run(["session", "link", "--chain", "a", "b", "c"])
        assert.strictEqual(chain.code, 0, chain.stderr)

        const unlinked = yield* d.run(["session", "unlink", "a", "--to", "b"])
        assert.strictEqual(unlinked.code, 0, unlinked.stderr)

        assert.deepStrictEqual(d.links, [
          { method: "Session.Link", spec: EdgeMutual.make({ ids: [{ id: "a" }, { id: "b" }, { id: "c" }] }) },
          {
            method: "Session.Link",
            spec: EdgeDirected.make({ from: [{ id: "a" }, { id: "b" }], to: [{ id: "c" }, { id: "d" }] }),
          },
          { method: "Session.Link", spec: EdgeChain.make({ ids: [{ id: "a" }, { id: "b" }, { id: "c" }] }) },
          { method: "Session.Unlink", spec: EdgeDirected.make({ from: [{ id: "a" }], to: [{ id: "b" }] }) },
        ])

        const bad = yield* d.run(["session", "link", "--chain", "a", "--to", "b"])
        assert.notStrictEqual(bad.code, 0, bad.stdout)
        assert.include(bad.stderr, "EmptyInput: give --chain or --to, not both")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
})

describe("bare vibest --detach and non-TTY session.claim", () => {
  type AttachCall = {
    readonly detach?: boolean
    readonly runtime?: string
    readonly callerEnv?: Record<string, string>
  }

  type LaunchCall = { readonly focus?: boolean; readonly runtime?: string }

  const entryDaemon = () =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-entry-cli-")
      const attaches: Array<AttachCall> = []
      const launches: Array<LaunchCall> = []
      const claims: Array<unknown> = []

      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://vibest")

        if (req.method === "GET" && url.pathname === "/api/daemon/ping")
          return replyJson(res, {
            protocol: PROTOCOL,
            version: VERSION,
            runtimes: [],
            capabilities: { agents: true },
          })

        if (req.method === "POST" && url.pathname === "/api/session/attach") {
          const body = JSON.parse((await readBody(req)) || "{}") as AttachCall
          attaches.push(body)

          return replyJson(res, {
            projectId: "prj_11111111111111111111111111",
            directory: home,
            hasRoot: false,
            place:
              body.detach === true
                ? { in: "launch", runtime: body.runtime ?? "hc" }
                : { in: "terminal", runtime: body.runtime ?? "hc", terminal: { address: "t1" } },
            running: null,
          })
        }

        if (req.method === "POST" && url.pathname === "/api/session/launch") {
          const body = JSON.parse((await readBody(req)) || "{}") as LaunchCall
          launches.push(body)

          return replyJson(res, {
            sessionId: "ses_11111111111111111111111111",
            projectId: "prj_11111111111111111111111111",
            runtime: body.runtime ?? "hc",
            terminal: { address: "t2" },
            place: "herdr-core t2",
            attach: ["env", "HC_SOCKET=/tmp/hc.sock", "hc", "attach", "t2"],
          })
        }

        if (req.method === "POST" && url.pathname === "/api/session/claim") {
          claims.push(JSON.parse((await readBody(req)) || "{}"))

          return replyJson(res, {
            sessionId: "ses_11111111111111111111111111",
            harnessSessionId: null,
            projectId: "prj_11111111111111111111111111",
            command: { file: "pi", args: [], env: {} },
          })
        }
      })

      yield* Effect.acquireRelease(
        Effect.callback<void>((resume) => void server.listen(`${home}/vibest.sock`, () => resume(Effect.void))),
        () => Effect.sync(() => server.close()),
      )

      const run = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
        vibest(home, { HOME: home, VIBEST_HOME: home, ...extra }, args)

      return { attaches, launches, claims, run }
    })

  it.effect(
    "--detach and -d inside an hc terminal launch a background pane (focus: false) instead of claiming the terminal",
    () =>
      Effect.gen(function* () {
        const d = yield* entryDaemon()
        const hcEnv = { HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: "/tmp/hc.sock" }

        for (const flag of ["--detach", "-d"]) {
          const r = yield* d.run([flag], hcEnv)
          assert.strictEqual(r.code, 0, `${flag}: ${r.stderr}`)
          assert.include(r.stdout, "session ses_11111111111111111111111111 is starting in herdr-core t2")
        }

        assert.lengthOf(d.attaches, 2)
        assert.isTrue(d.attaches[0]!.detach)
        assert.isTrue(d.attaches[1]!.detach)
        assert.lengthOf(d.launches, 2)
        assert.strictEqual(d.launches[0]!.focus, false)
        assert.strictEqual(d.launches[1]!.focus, false)
        assert.lengthOf(d.claims, 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )

  it.effect(
    "non-TTY bare vibest without --detach on a terminal placement refuses before calling session.claim",
    () =>
      Effect.gen(function* () {
        const d = yield* entryDaemon()
        const r = yield* d.run([], { HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: "/tmp/hc.sock" })
        assert.notStrictEqual(r.code, 0, r.stdout)
        assert.include(r.stderr, "LaunchFailed")
        assert.include(r.stderr, "interactive TTY")
        assert.include(r.stderr, "--detach")
        assert.lengthOf(d.claims, 0)
        assert.lengthOf(d.launches, 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
})
