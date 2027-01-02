import fs from "node:fs"
import http from "node:http"

import { assert, describe, it } from "@effect/vitest"
import { VERSION, testLayer } from "@vibest/cli/fakes/fakes"
import { type TestServices } from "@vibest/cli/fakes/session"
import { nextProcess } from "@vibest/cli/fakes/sessions-helpers"
import { httpServer } from "@vibest/cli/vibestd/platform.bun"
import { pidOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY, CLAUDE, PI } from "@vibest/core/fakes/harnesses"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { Project } from "@vibest/core/project"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { agy as agyHarness } from "@vibest/plugin-harnesses"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { GENERATION, peerHeaders, sessionHeaders, type SessionIdentity } from "@vibest/protocol/protocol"
import { OPENAPI_JSON } from "@vibest/protocol/script/contract"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import {
  GENERATION_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  SESSION_HEADER,
  VIA_HEADER,
  viaOf,
} from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import * as Server from "@vibest/server/server"
import { Effect, FileSystem, Layer, type Scope } from "effect"

const shipped = agyHarness(FileSystem.makeNoop({}))

const agy = { ...AGY, guardCall: shipped.guardCall!, guardAnswer: shipped.guardAnswer! }

const servedHttp = () =>
  Server.layer.pipe(
    Layer.provide(Layer.unwrap(Effect.map(Layout, (layout) => httpServer(layout.socket)))),
    Layer.provideMerge(Project.layer),
    Layer.provideMerge(testLayer({ harnesses: [{ ...CLAUDE, delivery: "pull" }, PI, agy] })),
  )

const test = <E>(name: string, program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>) =>
  it.live(name, () => program.pipe(Effect.scoped, Effect.provide(servedHttp())))

const postUnix = (socketPath: string, path: string, headers: Record<string, string>, body: string) =>
  Effect.promise(
    () =>
      new Promise<{ readonly status: number; readonly body: unknown }>((resolve, reject) => {
        const req = http.request(
          {
            socketPath,
            method: "POST",
            path,
            headers: {
              "content-type":
                path === "/api/hook/claude/ready" || path === "/api/session/run" ? "application/json" : "text/plain",
              ...headers,
            },
          },
          (res) => {
            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk
            })
            res.on("end", () => {
              let parsed: unknown = undefined

              if (text !== "") {
                try {
                  parsed = JSON.parse(text)
                } catch {
                  parsed = text
                }
              }

              resolve({ status: res.statusCode ?? 0, body: parsed })
            })
          },
        )

        req.on("error", reject)
        req.write(body)
        req.end()
      }),
  )

interface Document {
  readonly paths: Record<
    string,
    Record<
      string,
      {
        readonly operationId: string
        readonly "x-vibest-header-sets"?: ReadonlyArray<ReadonlyArray<string>>
        readonly parameters: ReadonlyArray<{ readonly name: string; readonly in: string; readonly required: boolean }>
      }
    >
  >
}

const send = (socketPath: string, method: string, path: string, headers: Record<string, string>, body: string) =>
  Effect.promise(
    () =>
      new Promise<{
        readonly status: number
        readonly tag?: string | undefined
        readonly message?: string | undefined
      }>((resolve, reject) => {
        const req = http.request(
          { socketPath, method, path, headers: { "content-type": "application/json", ...headers } },
          (res) => {
            const status = res.statusCode ?? 0

            if (status < 400) {
              res.destroy()
              resolve({ status })

              return
            }

            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk
            })
            res.on("end", () => {
              const error = JSON.parse(text) as { _tag?: string; message?: string }
              resolve({ status, tag: error._tag, message: error.message })
            })
          },
        )

        req.setTimeout(3000, () => {
          req.destroy()
          resolve({ status: 0 })
        })
        req.on("error", reject)
        req.end(method === "GET" || method === "DELETE" ? undefined : body)
      }),
  )

const project = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const herdr = yield* FakeRuntime
  const layout = yield* Layout
  const repo = yield* makeRepository
  const key = yield* projectOf(repo)

  const entry = yield* sessionStore.startRoot(
    key,
    "claude",
    {
      runtime: RUNTIME,
      target: { id: "test/coord" },
    },
    { agent: "coordinator" },
  )

  yield* herdr.seedAgent("test/coord")
  const sessions = yield* Session.Service

  const { sessionId: worker } = yield* sessions.run({
    agent: "general",
    root: repo,
    parentSessionId: "creator",
    projectId: key,
    name: "Fix the guard",
    prompt: "do it",
    runtime: "herdr",
    harness: "claude",
  })

  const projectId = entry.projectId

  const call = (path: string, who: Partial<SessionIdentity> & { sessionId: string }, body = "{}") =>
    postUnix(layout.socket, path, sessionHeaders({ projectId: String(projectId), harness: "claude", ...who }), body)

  return {
    sessionStore,
    herdr,
    entryId: entry.sessionId,
    worker,
    projectId,
    repo,
    key,
    sessions,
    call,
    inbox: yield* Inbox.Service,
  }
})

describe("vibestd's unified HTTP API", () => {
  test(
    "a path no endpoint has is 404 EndpointNotFound and an unaccepted content type is 415 UnsupportedMediaType",
    Effect.gen(function* () {
      const { worker, projectId } = yield* project
      const layout = yield* Layout

      const missing = yield* postUnix(layout.socket, "/api/nosuch?x=1", {}, "{}")
      assert.strictEqual(missing.status, 404)
      assert.strictEqual((missing.body as { _tag?: string })._tag, "EndpointNotFound")
      assert.strictEqual((missing.body as { message?: string }).message, "no endpoint answers POST /api/nosuch")

      const plain = yield* postUnix(
        layout.socket,
        "/api/hook/claude/ready",
        {
          ...sessionHeaders({ projectId: String(projectId), sessionId: worker, harness: "claude" }),
          "content-type": "text/plain",
        },
        "{}",
      )

      assert.strictEqual(plain.status, 415)
      assert.strictEqual((plain.body as { _tag?: string })._tag, "UnsupportedMediaType")
      assert.strictEqual((plain.body as { contentType?: string }).contentType, "text/plain")
    }),
  )

  test(
    "a late Ready from the process a restart replaced changes nothing; the restarted harness's Ready is taken",
    Effect.gen(function* () {
      const { call, worker, sessionStore } = yield* project
      yield* until(sessionStore.getSession(worker), (s) => (s ? (s.process?.placedAt ?? null) : undefined) != null)
      const first = (yield* sessionStore.currentProcessId(worker))!

      const ready = (process: number, pid: number, pluginVersion = VERSION) =>
        call(
          "/api/hook/claude/ready",
          { sessionId: worker, process: String(process), pluginVersion },
          JSON.stringify({ pid }),
        )

      assert.deepStrictEqual((yield* ready(first, 111)).body, { processId: first })
      yield* nextProcess(worker)
      const second = (yield* sessionStore.currentProcessId(worker))!
      assert.notStrictEqual(second, first)
      const late = yield* ready(first, 111)
      assert.strictEqual(late.status, 200)
      assert.deepStrictEqual(late.body, {})
      assert.isUndefined(yield* sessionStore.readyAt(worker))
      assert.isUndefined(pidOf((yield* sessionStore.getSession(worker))!))
      assert.deepStrictEqual((yield* ready(first, 222, "0.0.2-next")).body, { processId: second })
      assert.isNumber(yield* sessionStore.readyAt(worker))
      assert.deepInclude((yield* sessionStore.getSession(worker))!.process, {
        pid: 222,
        integration: { version: "0.0.2-next", protocol: PROTOCOL },
      })
    }),
  )

  test(
    "Ready takes {} and a numeric pid; a malformed body or a wrong pid type is 400 InvalidRequest and changes nothing",
    Effect.gen(function* () {
      const { call, worker, sessionStore } = yield* project
      yield* until(sessionStore.getSession(worker), (s) => (s ? (s.process?.placedAt ?? null) : undefined) != null)
      const process = (yield* sessionStore.currentProcessId(worker))!

      const ready = (body: string) =>
        call("/api/hook/claude/ready", { sessionId: worker, process: String(process) }, body)

      const pid = () => Effect.map(sessionStore.getSession(worker), (session) => pidOf(session!))
      const readyAt = yield* sessionStore.readyAt(worker)
      const reportedPid = yield* pid()

      const badJson = yield* ready("{")
      assert.strictEqual(badJson.status, 400)
      assert.strictEqual(yield* sessionStore.readyAt(worker), readyAt)
      assert.strictEqual(yield* pid(), reportedPid)

      const badPid = yield* ready(JSON.stringify({ pid: "x" }))
      assert.strictEqual(badPid.status, 400)
      assert.strictEqual((badPid.body as { _tag?: string })._tag, "InvalidRequest")
      assert.strictEqual(yield* sessionStore.readyAt(worker), readyAt)

      const longKey = `K${"x".repeat(1_100)}`

      const long = yield* call(
        "/api/session/run",
        { sessionId: worker },
        JSON.stringify({ prompt: "p", callerEnv: {}, env: { [longKey]: 5 } }),
      )

      assert.strictEqual(long.status, 400)
      assert.include((long.body as { message?: string }).message, longKey)
      assert.strictEqual(yield* pid(), reportedPid)

      const empty = yield* ready("{}")
      assert.deepStrictEqual(empty, { status: 200, body: { processId: process } })
      assert.isNumber(yield* sessionStore.readyAt(worker))
      assert.strictEqual(yield* pid(), reportedPid)

      const numbered = yield* ready(JSON.stringify({ pid: 1 }))
      assert.deepStrictEqual(numbered, { status: 200, body: { processId: process } })
      assert.strictEqual(pidOf((yield* sessionStore.getSession(worker))!), 1)
    }),
  )

  test(
    "a relative path is refused by the name of its field",
    Effect.gen(function* () {
      const { key, worker } = yield* project
      const { socket } = yield* Layout
      const headers = sessionHeaders({ sessionId: worker, projectId: String(key), harness: "claude" })

      const refused = yield* send(
        socket,
        "POST",
        "/api/project/location",
        headers,
        JSON.stringify({ directory: "combo" }),
      )

      assert.strictEqual(refused.status, 400)
      assert.strictEqual(refused.tag, "InvalidRequest")
      assert.include(refused.message ?? "", '"combo" is not an absolute path')
      assert.include(refused.message ?? "", "directory")
    }),
  )

  test(
    "/api/hook/<harness>/guard runs guardInputsOf and answers allow/deny in each harness's own format, with agy's shipped adapter",
    Effect.gen(function* () {
      const { call, key, repo, sessions, worker } = yield* project

      const { sessionId: agyId } = yield* sessions.run({
        agent: "general",
        root: repo,
        parentSessionId: "creator",
        projectId: key,
        name: "Agy guard",
        prompt: "do it",
        runtime: "herdr",
        harness: "agy",
      })

      const identityReason =
        "vibest runs with the agent's own VIBEST_SESSION_ID; a command that changes or clears it is refused."

      const claudeAllow = yield* call(
        "/api/hook/claude/guard",
        { sessionId: worker, harness: "claude" },
        JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: repo }),
      )

      assert.deepStrictEqual(claudeAllow, { status: 200, body: {} })

      const claudeDeny = yield* call(
        "/api/hook/claude/guard",
        { sessionId: worker, harness: "claude" },
        JSON.stringify({ tool_name: "Bash", tool_input: { command: "VIBEST_SESSION_ID=other vibest ls" }, cwd: repo }),
      )

      assert.deepStrictEqual(claudeDeny, { status: 200, body: { deny: identityReason } })

      const agyUnmapped = yield* call(
        "/api/hook/agy/guard",
        { sessionId: agyId, harness: "agy" },
        JSON.stringify({ cwd: repo, toolCall: { name: "list_dir", args: {} } }),
      )

      assert.deepStrictEqual(agyUnmapped, { status: 200, body: { decision: "allow" } })

      const agyAllow = yield* call(
        "/api/hook/agy/guard",
        { sessionId: agyId, harness: "agy" },
        JSON.stringify({ cwd: repo, toolCall: { name: "run_command", args: { CommandLine: "git status" } } }),
      )

      assert.deepStrictEqual(agyAllow, { status: 200, body: { decision: "allow" } })

      const agyDeny = yield* call(
        "/api/hook/agy/guard",
        { sessionId: agyId, harness: "agy" },
        JSON.stringify({
          cwd: repo,
          toolCall: { name: "run_command", args: { CommandLine: "VIBEST_SESSION_ID=other vibest ls" } },
        }),
      )

      assert.deepStrictEqual(agyDeny, { status: 200, body: { decision: "deny", reason: identityReason } })

      const agyMalformed = yield* call("/api/hook/agy/guard", { sessionId: agyId, harness: "agy" }, "not json")
      assert.strictEqual(agyMalformed.status, 200)
      assert.strictEqual((agyMalformed.body as { decision: string }).decision, "deny")
      assert.include((agyMalformed.body as { reason: string }).reason, "vibest could not check this tool call")
    }),
  )

  test(
    "GET /openapi.json serves the committed openapi.json",
    Effect.gen(function* () {
      const layout = yield* Layout

      const served = yield* Effect.promise(
        () =>
          new Promise<string>((resolve, reject) => {
            http
              .get({ socketPath: layout.socket, path: "/openapi.json" }, (res) => {
                let text = ""
                res.setEncoding("utf8")
                res.on("data", (chunk: string) => {
                  text += chunk
                })
                res.on("end", () => resolve(text))
              })
              .on("error", reject)
          }),
      )

      assert.deepStrictEqual(JSON.parse(served), JSON.parse(fs.readFileSync(OPENAPI_JSON, "utf8")))
    }),
  )
  test(
    "every operation: exactly its documented required headers pass the header and access middleware, and leaving any one out is refused",
    Effect.gen(function* () {
      const { worker, projectId, sessionStore } = yield* project
      const layout = yield* Layout
      yield* until(sessionStore.getSession(worker), (s) => (s?.process?.placedAt ?? null) !== null)
      const environmentId = newUuid()

      const values = new Map([
        [PROTOCOL_HEADER, String(PROTOCOL)],
        [GENERATION_HEADER, String(GENERATION)],
        [VIA_HEADER, viaOf(environmentId)],
        [SESSION_HEADER, worker],
        [PROJECT_HEADER, String(projectId)],
      ])

      const hello = yield* send(
        layout.socket,
        "POST",
        "/api/remote/hello",
        peerHeaders(environmentId),
        JSON.stringify({ environmentId, name: "peer", callsMe: "local" }),
      )

      assert.strictEqual(hello.status, 200)

      const document = JSON.parse(fs.readFileSync(OPENAPI_JSON, "utf8")) as Document

      const refused = (answer: { readonly tag?: string | undefined; readonly message?: string | undefined }) =>
        answer.tag === "ProtocolRejected" ||
        answer.tag === "InvalidCaller" ||
        (answer.tag === "Forbidden" && /is an agent's own/.test(answer.message ?? ""))

      for (const [route, item] of Object.entries(document.paths))
        for (const [method, operation] of Object.entries(item)) {
          const path = route.replace(/\{(\w+)\}/g, (_, name: string) => (name === "harness" ? "claude" : "x"))
          const required = operation.parameters.filter((p) => p.in === "header" && p.required).map((p) => p.name)

          const headers = (names: ReadonlyArray<string>) =>
            Object.fromEntries(names.map((name) => [name, values.get(name)!]))

          const answered = (names: ReadonlyArray<string>) =>
            send(layout.socket, method.toUpperCase(), path, headers(names), "null")

          const sets = operation["x-vibest-header-sets"]

          for (const set of sets ?? [[]]) {
            const names = [...required, ...set]
            const full = yield* answered(names)

            assert.isFalse(
              refused(full),
              `${operation.operationId} with ${names.join(", ")}: ${full.tag} ${full.message}`,
            )

            for (const missing of names) {
              const without = yield* answered(names.filter((name) => name !== missing))

              assert.isTrue(
                refused(without),
                `${operation.operationId} with ${names.join(", ")} but ${missing}: ${without.tag} ${without.message}`,
              )
            }
          }

          if (sets !== undefined) {
            const neither = yield* answered(required)

            assert.isTrue(refused(neither), `${operation.operationId} with neither header set: ${neither.tag}`)
          }
        }
    }),
  )
})
