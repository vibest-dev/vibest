import { assert, describe, it } from "@effect/vitest"
import { runVibest as vibest, tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Path, Schema } from "effect"

import * as Platform from "#platform"

import { fakeVibestd, readBody, replyJson } from "./fake-vibestd.ts"

const TIMEOUT = 30_000

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))

describe("vibest CLI without vibestd", () => {
  it.effect(
    "an agent's vibest does not start vibestd: it fails ServerUnavailable and creates no home",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* tempDirectory("vibest-cli-")
        const vibestHome = path.join(home, "vibest")
        const agent = { VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd" }
        const r = yield* vibest(home, { HOME: home, VIBEST_HOME: vibestHome, ...agent }, ["ls"])
        assert.deepStrictEqual([r.code, r.stdout], [1, ""])
        assert.match(
          r.stderr,
          /^ServerUnavailable: vibestd is unreachable on .*\nNext \(the user\): Ask the user to check it/,
        )
        assert.isFalse(yield* fs.exists(vibestHome))

        for (const dir of [".claude", ".pi"]) assert.isFalse(yield* fs.exists(path.join(home, dir)), dir)
      }).pipe(Effect.provide(Platform.services)),
    TIMEOUT,
  )

  const fakeServer = (
    capabilities: Record<string, boolean>,
    answer: (n: number) => Schema.JsonObject | undefined,
    load: "silent" | "unknown" = "silent",
  ) =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-requests-")
      const sends: Array<{ id: string; request?: string }> = []

      yield* fakeVibestd(home, capabilities, async (req, res, url) => {
        const sendMatch = /^\/api\/session\/([^/]+)\/send$/.exec(url.pathname)

        if (req.method === "POST" && sendMatch !== null) {
          const body = JSON.parse((await readBody(req)) || "{}") as { requestId?: string }
          sends.push({
            id: decodeURIComponent(sendMatch[1]!),
            ...(body.requestId !== undefined && { request: body.requestId }),
          })
          const out = answer(sends.length)

          if (out === undefined) return void res.socket?.destroy()

          return replyJson(res, out)
        }

        if (req.method === "GET" && url.pathname === "/api/machine/load" && load === "unknown")
          return replyJson(res, { error: "NotFound" }, 404)
      })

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
          const d = yield* fakeServer(capabilities, () => undefined, load)
          const r = yield* d.status.pipe(Effect.timeout("10 seconds"))
          assert.strictEqual(r.code, 0, `${load}: ${r.stderr}`)
          const status = decodeJson(r.stdout) as { server: { status: string; load?: unknown } }
          assert.strictEqual(status.server.status, "running", load)
          assert.isUndefined(status.server.load, load)
        }
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
  it.effect(
    "send whose connection drops after the request: sent once more with the same request id, the output unchanged",
    () =>
      Effect.gen(function* () {
        const d = yield* fakeServer({ requests: true }, (n) => (n === 1 ? undefined : { sessionId: id }))
        const r = yield* d.send
        assert.strictEqual(r.code, 0, r.stderr)
        assert.deepStrictEqual(decodeJson(r.stdout), { sessionId: id })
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
        const d = yield* fakeServer({ http: true }, (n) => (n === 1 ? undefined : { sessionId: id }))
        const r = yield* d.send
        assert.strictEqual(r.code, 1, r.stdout)
        assert.lengthOf(d.sends, 1)
        assert.isUndefined(d.sends[0]!.request)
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

  const entryServer = () =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-entry-cli-")
      const attaches: Array<AttachCall> = []
      const launches: Array<LaunchCall> = []
      const claims: Array<unknown> = []

      yield* fakeVibestd(home, { agents: true }, async (req, res, url) => {
        if (req.method === "POST" && url.pathname === "/api/project/location")
          return replyJson(res, {
            projectId: "prj_11111111111111111111111111",
            directory: home,
            archivedAt: null,
            repositories: [],
          })

        if (req.method === "POST" && url.pathname === "/api/session/attach") {
          const body = JSON.parse((await readBody(req)) || "{}") as AttachCall
          attaches.push(body)

          return replyJson(res, {
            projectId: "prj_11111111111111111111111111",
            directory: home,
            firstStart: true,
            place:
              body.detach === true
                ? { type: "launch", runtime: body.runtime ?? "hc" }
                : { type: "terminal", runtime: body.runtime ?? "hc", terminal: { address: "t1" } },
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
            location: "herdr-core t2",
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

      const run = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
        vibest(home, { HOME: home, VIBEST_HOME: home, ...extra }, args)

      return { attaches, launches, claims, run }
    })

  it.effect(
    "--detach and -d inside an hc terminal launch a background pane (focus: false) instead of claiming the terminal",
    () =>
      Effect.gen(function* () {
        const d = yield* entryServer()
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
        const d = yield* entryServer()
        const r = yield* d.run([], { HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: "/tmp/hc.sock" })
        assert.notStrictEqual(r.code, 0, r.stdout)
        assert.include(r.stderr, "SessionLaunchFailed")
        assert.include(r.stderr, "interactive TTY")
        assert.include(r.stderr, "--detach")
        assert.lengthOf(d.claims, 0)
        assert.lengthOf(d.launches, 0)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    TIMEOUT,
  )
})
