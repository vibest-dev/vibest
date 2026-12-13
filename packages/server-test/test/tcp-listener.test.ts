import http from "node:http"

import { BunHttpServer } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { PluginLoader } from "@vibest/core/plugin"
import { SessionStore } from "@vibest/core/session/store"
import {
  AUTHORIZATION_HEADER,
  bearer,
  DIRECTORY_HEADER,
  HARNESS_HEADER,
  harnessHeaderValue,
  MACHINE_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  SESSION_HEADER,
  USER_AGENT_HEADER,
  MINIMAL_ANSWER,
  PREFER_HEADER,
} from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { EdgeMutual } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import * as TcpListener from "@vibest/server/tcp-listener"
import { makeRepository, until } from "@vibest/testkit/fakes"
import * as Platform from "@vibest/testkit/platform"
import { asEntry, client, served } from "@vibest/testkit/rpc-helpers"
import { Duration, Effect, Layer, Predicate, Schema } from "effect"

const listenerDeps = Layer.merge(
  Layer.succeed(
    TcpListener.ListenerLayer,
    BunHttpServer.layerServer({
      hostname: "127.0.0.1",
      port: 0,
      gracefulShutdownTimeout: Duration.millis(100),
    }),
  ),
  Layer.succeed(PluginLoader, Platform.makePluginLoader()),
)

const servedWithListener = () => {
  const base = served()

  return Layer.merge(TcpListener.layer.pipe(Layer.provide(listenerDeps), Layer.provide(base)), base)
}

type RequestBody = Schema.JsonObject | { readonly spec: typeof EdgeMutual.Encoded }

const httpReq = (port: number, method: string, path: string, headers: Record<string, string>, body?: RequestBody) =>
  Effect.promise(
    () =>
      new Promise<{
        readonly status: number
        readonly body: string
        readonly headers: http.IncomingHttpHeaders
      }>((resolve, reject) => {
        const text = body === undefined ? undefined : JSON.stringify(body)

        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            path,
            method,
            headers: {
              ...(text !== undefined && { "content-type": "application/json" }),
              ...headers,
            },
          },
          (res) => {
            let out = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              out += chunk
            })
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: out, headers: res.headers }))
          },
        )

        req.on("error", reject)

        if (text !== undefined) req.write(text)
        req.end()
      }),
  )

const openSse = (port: number, path: string, headers: Record<string, string>) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly nextEvent: (label: string) => Effect.Effect<unknown>
          readonly close: () => void
        }>((resolve, reject) => {
          const events: Array<Schema.Json> = []
          const waiters: Array<(ev: Schema.Json) => void> = []
          let buf = ""

          const req = http.request({ hostname: "127.0.0.1", port, path, method: "GET", headers }, (res) => {
            if ((res.statusCode ?? 0) !== 200) {
              reject(new Error(`SSE status ${res.statusCode}`))

              return
            }

            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              buf += chunk

              for (;;) {
                const idx = buf.indexOf("\n\n")

                if (idx === -1) break
                const block = buf.slice(0, idx)
                buf = buf.slice(idx + 2)

                for (const line of block.split("\n")) {
                  if (!line.startsWith("data:")) continue
                  const data = JSON.parse(line.slice(5).trim())
                  const waiter = waiters.shift()

                  if (waiter) waiter(data)
                  else events.push(data)
                }
              }
            })

            const nextEvent = (label: string) =>
              Effect.promise(
                () =>
                  new Promise<unknown>((resEv, rejEv) => {
                    if (events.length > 0) {
                      resEv(events.shift()!)

                      return
                    }

                    const timer = setTimeout(() => rejEv(new Error(`timed out waiting for SSE (${label})`)), 3_000)

                    waiters.push((ev) => {
                      clearTimeout(timer)
                      resEv(ev)
                    })
                  }),
              )

            resolve({
              nextEvent,
              close: () => {
                req.destroy()
                res.destroy()
              },
            })
          })

          req.on("error", reject)
          req.end()
        }),
    ),
    (s) => Effect.sync(s.close),
  )

describe("the TCP listener", () => {
  it.live("exposes its endpoint on 127.0.0.1 when enabled", () =>
    Effect.gen(function* () {
      const info = yield* TcpListener.Service
      assert.strictEqual(info.url, `http://127.0.0.1:${info.port}`)
      assert.isAbove(info.port, 0)
      assert.match(info.token, /^[a-f0-9]{64}$/)
      assert.strictEqual(info.protocol, PROTOCOL)
    }).pipe(Effect.provide(servedWithListener())),
  )

  it.live("rejects a missing or wrong bearer token with 401 and any Origin header with 403", () =>
    Effect.gen(function* () {
      const info = yield* TcpListener.Service

      const missingToken = yield* httpReq(info.port, "GET", "/api/machine", { [PROTOCOL_HEADER]: String(PROTOCOL) })
      assert.strictEqual(missingToken.status, 401)
      assert.strictEqual(missingToken.headers["www-authenticate"], "Bearer")
      assert.strictEqual(JSON.parse(missingToken.body)._tag, "Unauthorized")

      const wrongToken = yield* httpReq(info.port, "GET", "/api/machine", {
        [AUTHORIZATION_HEADER]: bearer("0".repeat(64)),
        [PROTOCOL_HEADER]: String(PROTOCOL),
      })

      assert.strictEqual(wrongToken.status, 401)

      const localhostOrigin = yield* httpReq(info.port, "GET", "/api/machine", {
        [AUTHORIZATION_HEADER]: bearer(info.token),
        [PROTOCOL_HEADER]: String(PROTOCOL),
        Origin: "http://localhost:3000",
      })

      assert.strictEqual(localhostOrigin.status, 403)
      assert.strictEqual(JSON.parse(localhostOrigin.body)._tag, "Forbidden")

      const nullOrigin = yield* httpReq(info.port, "GET", "/api/machine", {
        [AUTHORIZATION_HEADER]: bearer(info.token),
        [PROTOCOL_HEADER]: String(PROTOCOL),
        Origin: "null",
      })

      assert.strictEqual(nullOrigin.status, 403)
    }).pipe(Effect.provide(servedWithListener())),
  )

  it.live(
    "forwards a call that names a machine by vibest-machine, after the token check, as the unix socket does",
    () =>
      Effect.gen(function* () {
        const info = yield* TcpListener.Service

        const unsigned = yield* httpReq(info.port, "GET", "/api/harness", {
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [MACHINE_HEADER]: "nowhere",
        })

        assert.strictEqual(unsigned.status, 401)

        const named = yield* httpReq(info.port, "GET", "/api/harness", {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [MACHINE_HEADER]: "nowhere",
        })

        assert.strictEqual(named.status, 404)
        assert.strictEqual(JSON.parse(named.body)._tag, "MachineNotFound")

        const addressed = yield* httpReq(
          info.port,
          "POST",
          `/api/session/${encodeURIComponent("nowhere/ses_x")}/send`,
          {
            [AUTHORIZATION_HEADER]: bearer(info.token),
            [PROTOCOL_HEADER]: String(PROTOCOL),
          },
          { text: "hi" },
        )

        assert.strictEqual(JSON.parse(addressed.body)._tag, "MachineNotFound")
      }).pipe(Effect.provide(servedWithListener())),
  )

  it.live("streams server.connected and live rows over SSE", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const info = yield* TcpListener.Service

        const sse = yield* openSse(info.port, "/api/event", {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })

        const first = yield* sse.nextEvent("server.connected")
        assert.isTrue(Predicate.hasProperty(first, "type") && first.type === "server.connected")

        const repo = yield* makeRepository
        const spawner = yield* asEntry(yield* client, repo)

        const ran = yield* spawner["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "watch live" },
        })

        const id = SessionId.make(ran.sessionId)

        yield* until(
          sessionStore.getSession(id),
          (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
        )

        let sawDelta = false

        for (let i = 0; i < 10 && !sawDelta; i++) {
          const ev = yield* sse.nextEvent(`delta-${i}`)

          if (Predicate.hasProperty(ev, "type") && (ev.type === "session.updated" || ev.type === "project.updated"))
            sawDelta = true
        }

        assert.isTrue(sawDelta, "expected live Project or Session delta over SSE")
      }),
    ).pipe(Effect.provide(servedWithListener())),
  )

  it.live(
    "serves every endpoint; one that needs a session, a project or another vibestd refuses the interface itself",
    () =>
      Effect.gen(function* () {
        const info = yield* TcpListener.Service

        const headers = {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
        }

        const ask = (method: string, path: string, body?: RequestBody) =>
          httpReq(info.port, method, path, headers, body)

        assert.strictEqual((yield* ask("GET", "/api/session")).status, 200)
        assert.strictEqual((yield* ask("GET", "/api/automation")).status, 200)

        assert.strictEqual((yield* ask("GET", "/api/issue")).status, 200)

        const created = yield* ask("POST", "/api/issue", { title: "nowhere" })
        assert.strictEqual(created.status, 403)
        assert.match(created.body, /issue\.create acts on a project/)

        const outbox = yield* ask("GET", "/api/remote/outbox")
        assert.strictEqual(outbox.status, 403)
        assert.match(outbox.body, /remote\.outbox is for another vibestd/)

        const ready = yield* ask("POST", "/api/hook/claude/ready", {})
        assert.strictEqual(ready.status, 403)
        assert.match(ready.body, /hook\.ready is an agent's own/)

        const stop = yield* ask("POST", "/api/server/stop", { instance: "x" })
        assert.strictEqual(stop.status, 403)
        assert.match(stop.body, /server\.stop is called by this machine's vibest CLI/)
      }).pipe(Effect.provide(servedWithListener())),
  )

  it.live("a user caller names the project by its id for issues, attention and project info", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const repo = yield* makeRepository
        const entry = yield* asEntry(yield* client, repo)

        const issue = yield* entry["server.issue"]["issue.create"]({
          headers: {},
          payload: { title: "seen by the interface" },
        })

        yield* entry["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "pick one" } })

        const headers = {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [PROJECT_HEADER]: issue.projectId,
        }

        const ask = (method: string, path: string, body?: RequestBody) =>
          httpReq(info.port, method, path, headers, body)

        const ids = (body: string, key: "issueId" | "attentionId") =>
          (JSON.parse(body) as { readonly data: ReadonlyArray<Record<string, string>> }).data.map((row) => row[key])

        const listed = yield* ask("GET", "/api/issue")
        assert.strictEqual(listed.status, 200, listed.body)
        assert.deepStrictEqual(ids(listed.body, "issueId"), [issue.issueId])

        const got = yield* ask("GET", `/api/issue/${issue.number}`)
        assert.strictEqual(got.status, 200, got.body)
        assert.strictEqual(
          (JSON.parse(got.body) as { readonly issue: { readonly issueId: string } }).issue.issueId,
          issue.issueId,
        )

        const items = yield* ask("GET", "/api/attention")
        assert.strictEqual(items.status, 200, items.body)
        assert.lengthOf(ids(items.body, "attentionId"), 1)

        const resolved = yield* ask("POST", "/api/attention/resolve", { all: true })
        assert.strictEqual(resolved.status, 200, resolved.body)
        assert.lengthOf((JSON.parse(resolved.body) as { readonly data: ReadonlyArray<unknown> }).data, 1)

        const project = yield* ask("GET", "/api/project/current")
        assert.strictEqual(project.status, 200, project.body)

        const global = { [AUTHORIZATION_HEADER]: bearer(info.token), [PROTOCOL_HEADER]: String(PROTOCOL) }
        const everywhere = yield* httpReq(info.port, "GET", `/api/issue/${issue.issueId}`, global)
        assert.strictEqual(everywhere.status, 200, everywhere.body)

        const byNumber = yield* httpReq(info.port, "GET", `/api/issue/${issue.number}`, global)
        assert.strictEqual(byNumber.status, 422, byNumber.body)
        assert.match(byNumber.body, /outside a project name the issue by its id/)

        for (let index = 0; index < 12; index++)
          yield* entry["server.issue"]["issue.create"]({ headers: {}, payload: { title: "t".repeat(2_000) } })

        const spilled = yield* httpReq(info.port, "GET", "/api/issue?limit=500", {
          ...headers,
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })

        assert.strictEqual(JSON.parse(spilled.body).itemCount, 13, spilled.body.slice(0, 200))
      }),
    ).pipe(Effect.provide(servedWithListener())),
  )

  it.live("strips non-protocol headers and never mutates session integration state", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const info = yield* TcpListener.Service

        const repo = yield* makeRepository
        const spawner = yield* asEntry(yield* client, repo)

        const ran = yield* spawner["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "spoof check" },
        })

        const id = SessionId.make(ran.sessionId)

        yield* until(
          sessionStore.getSession(id),
          (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
        )

        const beforeIntegration = (yield* sessionStore.getSession(id))?.process?.integration

        const sse = yield* openSse(info.port, "/api/event", {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [SESSION_HEADER]: id,
          [USER_AGENT_HEADER]: "vibest-pi/9.9.9-spoofed",
          [DIRECTORY_HEADER]: "%ZZ",
        })

        const first = yield* sse.nextEvent("spoof-server.connected")
        assert.isTrue(Predicate.hasProperty(first, "type") && first.type === "server.connected")

        const afterIntegration = (yield* sessionStore.getSession(id))?.process?.integration
        assert.deepStrictEqual(afterIntegration, beforeIntegration)

        const before = (yield* sessionStore.getSession(id))!

        const spoofedEnd = yield* httpReq(
          info.port,
          "POST",
          "/api/hook/pi/execution-end",
          {
            [AUTHORIZATION_HEADER]: bearer(info.token),
            [PROTOCOL_HEADER]: String(PROTOCOL),
            [SESSION_HEADER]: id,
            [PROJECT_HEADER]: String(before.projectId),
            [HARNESS_HEADER]: harnessHeaderValue("pi", "spoofed-conversation"),
          },
          {},
        )

        assert.strictEqual(spoofedEnd.status, 204, spoofedEnd.body)
        const after = (yield* sessionStore.getSession(id))!
        assert.strictEqual(after.process?.harnessSessionId, before.process?.harnessSessionId)
      }),
    ).pipe(Effect.provide(servedWithListener())),
  )

  it.live("serves user control endpoints over the TCP listener", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const repo = yield* makeRepository

        const headers = {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
        }

        const call = (method: string, path: string, body?: RequestBody, project?: string) =>
          httpReq(
            info.port,
            method,
            path,
            project === undefined ? headers : { ...headers, [PROJECT_HEADER]: project },
            body,
          ).pipe(
            Effect.map((r) => {
              assert.isTrue(r.status >= 200 && r.status < 300, `${method} ${path} failed (${r.status}): ${r.body}`)

              return r.body === "" ? undefined : JSON.parse(r.body)
            }),
          )

        assert.isArray(((yield* call("GET", "/api/machine")) as { readonly data: unknown }).data)

        const harnesses = (yield* call("GET", "/api/harness")) as {
          readonly data: ReadonlyArray<{ readonly harnessId: string }>
        }

        const first = harnesses.data[0]!.harnessId

        assert.strictEqual(
          ((yield* call("GET", `/api/harness/${first}`)) as { readonly harnessId: string }).harnessId,
          first,
        )
        assert.isArray(((yield* call("GET", `/api/harness/${first}/model`)) as { readonly data: unknown }).data)
        assert.isObject(yield* call("GET", "/api/agent"))

        const opened = (yield* call("POST", "/api/project/location", { directory: repo })) as {
          readonly projectId: string
          readonly directory: string
        }

        assert.strictEqual(opened.directory, repo)

        const launched = (yield* call(
          "POST",
          "/api/session/launch",
          { harness: "pi", runtime: "herdr" },
          opened.projectId,
        )) as { readonly sessionId: string; readonly projectId: string }

        assert.strictEqual(launched.projectId, opened.projectId)

        const got = (yield* call("GET", `/api/session/${launched.sessionId}`)) as {
          readonly session: { readonly sessionId: string }
        }

        assert.strictEqual(got.session.sessionId, launched.sessionId)

        const sent = (yield* call("POST", `/api/session/${launched.sessionId}/send`, {
          text: "hello over tcp",
        })) as { readonly sessionId: string }

        assert.strictEqual(sent.sessionId, launched.sessionId)

        const second = (yield* call(
          "POST",
          "/api/session/launch",
          { harness: "pi", runtime: "herdr", harnessSession: "new" },
          opened.projectId,
        )) as { readonly sessionId: string }

        assert.notStrictEqual(second.sessionId, launched.sessionId)

        const linked = (yield* call("POST", "/api/session/link", {
          spec: Schema.encodeSync(EdgeMutual)(
            EdgeMutual.make({ sessions: [{ sessionId: launched.sessionId }, { sessionId: second.sessionId }] }),
          ),
        })) as { readonly edges: ReadonlyArray<unknown> }

        assert.strictEqual(linked.edges.length, 2)

        const unlinked = (yield* call("POST", "/api/session/unlink", {
          spec: Schema.encodeSync(EdgeMutual)(
            EdgeMutual.make({ sessions: [{ sessionId: launched.sessionId }, { sessionId: second.sessionId }] }),
          ),
        })) as { readonly edges: ReadonlyArray<unknown> }

        assert.strictEqual(unlinked.edges.length, 2)

        yield* call("POST", `/api/session/${launched.sessionId}/seen`, { finishedTurns: 1 })
        yield* call("POST", `/api/session/${second.sessionId}/stop`)
        yield* call("POST", `/api/session/${second.sessionId}/archive`, {})

        const other = (yield* call("POST", "/api/project/location", { directory: yield* makeRepository })) as {
          readonly projectId: string
        }

        const archived = (yield* call("POST", `/api/project/${other.projectId}/archive`, {})) as {
          readonly projectId: string
        }

        assert.strictEqual(archived.projectId, other.projectId)

        const listed = (query: string) =>
          call("GET", `/api/project${query}`).pipe(
            Effect.map((rows) =>
              (rows as { readonly data: ReadonlyArray<{ readonly projectId: string }> }).data.map(
                (row) => row.projectId,
              ),
            ),
          )

        assert.notInclude(yield* listed(""), other.projectId)
        assert.include(yield* listed("?archived=true"), other.projectId)
      }),
    ).pipe(Effect.provide(servedWithListener())),
  )

  it.live("serves user control endpoints that once needed the CLI", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const repo = yield* makeRepository
        const entry = yield* asEntry(yield* client, repo)

        const asked = yield* entry["server.attention"]["attention.open"]({
          headers: {},
          payload: { summary: "pick one" },
        })

        const headers = {
          [AUTHORIZATION_HEADER]: bearer(info.token),
          [PROTOCOL_HEADER]: String(PROTOCOL),
        }

        const call = (method: string, path: string, body?: RequestBody) =>
          httpReq(info.port, method, path, headers, body)

        const ok = (method: string, path: string, body?: RequestBody) =>
          httpReq(info.port, method, path, { ...headers, [PROJECT_HEADER]: asked.projectId }, body).pipe(
            Effect.map((r) => {
              assert.isTrue(r.status >= 200 && r.status < 300, `${method} ${path} failed (${r.status}): ${r.body}`)

              return r.body === "" ? undefined : JSON.parse(r.body)
            }),
          )

        const replied = (yield* ok("POST", "/api/attention/resolve", {
          attentionId: asked.attentionId,
          message: "the first",
        })) as { readonly data: ReadonlyArray<{ readonly attentionId: string }> }

        assert.strictEqual(replied.data[0]?.attentionId, asked.attentionId)
        assert.isArray(((yield* ok("GET", "/api/experimental/agent/outdated")) as { readonly data: unknown }).data)
        yield* ok("PUT", "/api/mcp/server/demo", { type: "local", command: ["echo"] })
        yield* ok("DELETE", "/api/mcp/server/demo")

        const noProject = yield* call("POST", "/api/attention/resolve", {
          attentionId: asked.attentionId,
          message: "again",
        })

        assert.strictEqual(noProject.status, 403)
        assert.match(noProject.body, /attention\.resolve acts on a project/)
      }),
    ).pipe(Effect.provide(servedWithListener())),
  )
})
