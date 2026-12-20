import { assert, describe, it } from "@effect/vitest"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Effect, Schema } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"
import { fakeVibestd, readBody, replyJson } from "./fake-vibestd.ts"
import { runVibest as vibest } from "./run.ts"

const TIMEOUT = 30_000
const environmentId = "abcd1234-abcd-4abc-8abc-abcd1234abcd"
const sessionId = "ses_11111111111111111111111111"

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))

describe("vibest CLI without vibestd", () => {
  const fakeServer = (
    capabilities: Record<string, boolean>,
    answer: (n: number) => Schema.JsonObject | undefined,
    load: "silent" | "unknown" = "silent",
  ) =>
    Effect.gen(function* () {
      const home = yield* tempDirectory("vibest-requests-")
      const sends: Array<{ sessionId: string; environmentId: string | string[] | undefined; request?: string }> = []

      yield* fakeVibestd(home, capabilities, async (req, res, url) => {
        const sendMatch = /^\/api\/session\/([^/]+)\/send$/.exec(url.pathname)

        if (req.method === "POST" && sendMatch !== null) {
          const body = JSON.parse((await readBody(req)) || "{}") as { requestId?: string }
          sends.push({
            sessionId: decodeURIComponent(sendMatch[1]!),
            environmentId: req.headers[ENVIRONMENT_ID_HEADER],
            ...(body.requestId !== undefined && { request: body.requestId }),
          })
          const out = answer(sends.length)

          if (out === undefined) return void res.socket?.destroy()

          return replyJson(res, out)
        }

        if (req.method === "GET" && url.pathname === "/api/experimental/environment/load" && load === "unknown")
          return replyJson(res, { error: "NotFound" }, 404)
      })

      const send = vibest(home, { HOME: home, VIBEST_HOME: home }, [
        "send",
        "--environment-id",
        environmentId,
        sessionId,
        "--",
        "hi",
      ])

      const status = vibest(home, { HOME: home, VIBEST_HOME: home }, ["status"])

      return { sends, send, status }
    })

  it.effect(
    "status prints what a running vibestd answers, with no load when the load does not come in time or that vibestd cannot read it",
    () =>
      Effect.gen(function* () {
        for (const [capabilities, load] of [
          [{ load: true }, "silent"],
          [{}, "unknown"],
        ] as const) {
          const d = yield* fakeServer(capabilities, () => undefined, load)
          const r = yield* d.status.pipe(Effect.timeout("10 seconds"))
          assert.strictEqual(r.code, 0, `${load}: ${r.stderr}`)
          const status = decodeJson(r.stdout) as { server: unknown; load: unknown }
          assert.isNotNull(status.server, load)
          assert.isNull(status.load, load)
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    TIMEOUT,
  )
  it.effect(
    "send whose connection drops after the request: sent once more with the same request id, the output unchanged",
    () =>
      Effect.gen(function* () {
        const d = yield* fakeServer({ requests: true }, (n) => (n === 1 ? undefined : { environmentId, sessionId }))
        const r = yield* d.send
        assert.strictEqual(r.code, 0, r.stderr)
        assert.deepStrictEqual(decodeJson(r.stdout), { environmentId, sessionId })
        assert.lengthOf(d.sends, 2)

        for (const sent of d.sends) assert.include(sent, { environmentId, sessionId })

        assert.match(d.sends[0]!.request!, /^[0-9a-f-]{36}$/)
        assert.strictEqual(d.sends[1]!.request, d.sends[0]!.request)
      }).pipe(Effect.scoped, Effect.provide(services)),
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
          const r = yield* d.run([flag, "--agent", "coordinator"], hcEnv)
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
      }).pipe(Effect.scoped, Effect.provide(services)),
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
      }).pipe(Effect.scoped, Effect.provide(services)),
    TIMEOUT,
  )
})
