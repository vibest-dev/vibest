import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { BunHttpServer } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { PluginLoader } from "@vibest/core/plugin"
import { Project } from "@vibest/core/project"
import { SessionStore } from "@vibest/core/session/store"
import { Output } from "@vibest/protocol/output"
import { sessionHeaders } from "@vibest/protocol/protocol"
import {
  AUTHORIZATION_HEADER,
  bearer,
  MACHINE_HEADER,
  MINIMAL_ANSWER,
  PREFER_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
} from "@vibest/schema/headers"
import { ProjectId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { SPILL_BYTES } from "@vibest/schema/spill"
import { PROTOCOL } from "@vibest/schema/version"
import * as Server from "@vibest/server/server"
import * as TcpListener from "@vibest/server/tcp-listener"
import { CLAUDE, makeRepository, newSessionId, projectOf, testLayer } from "@vibest/testkit/fakes"
import { peerSession, served as unixServed, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { SchemaType } from "@vibest/util/schema-type"
import { Context, Deferred, Duration, Effect, Layer } from "effect"

const served = () =>
  Server.layer.pipe(
    Layer.provide(Layer.unwrap(Effect.map(Layout, (layout) => Platform.httpServer(layout.socket)))),
    Layer.provideMerge(Project.layer),
    Layer.provideMerge(testLayer({ harnesses: [CLAUDE] })),
  )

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

const servedWithTcp =
  (ready: Deferred.Deferred<TcpListener.Endpoint>) => (options?: Parameters<typeof unixServed>[0]) => {
    const base = unixServed(options)

    return Layer.merge(
      TcpListener.layer.pipe(
        Layer.provide(listenerDeps),
        Layer.provide(base),
        Layer.tap((ctx) => Deferred.succeed(ready, Context.get(ctx, TcpListener.Service))),
      ),
      base,
    )
  }

const call = (socketPath: string, method: string, path: string, headers: Record<string, string>, body?: string) =>
  Effect.promise(
    () =>
      new Promise<{ readonly status: number; readonly text: string }>((resolve, reject) => {
        const req = http.request(
          { socketPath, method, path, headers: { "content-type": "application/json", ...headers } },
          (res) => {
            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk
            })
            res.on("end", () => resolve({ status: res.statusCode ?? 0, text }))
          },
        )

        req.on("error", reject)
        req.end(body)
      }),
  )

const tcpCall = (port: number, method: string, path: string, headers: Record<string, string>, body?: string) =>
  Effect.promise(
    () =>
      new Promise<{ readonly status: number; readonly text: string }>((resolve, reject) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            method,
            path,
            headers: { "content-type": "application/json", ...headers },
          },
          (res) => {
            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk
            })
            res.on("end", () => resolve({ status: res.statusCode ?? 0, text }))
          },
        )

        req.on("error", reject)
        req.end(body)
      }),
  )

const firstEvent = (socketPath: string, requestPath: string, headers: Record<string, string>) =>
  Effect.promise(
    () =>
      new Promise<{ readonly status: number; readonly type: string | undefined; readonly text: string }>(
        (resolve, reject) => {
          const req = http.request({ socketPath, method: "GET", path: requestPath, headers }, (res) => {
            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk

              if (!text.includes("\n\n")) return
              req.destroy()
              resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"], text })
            })
          })

          req.on("error", (error: NodeJS.ErrnoException) => {
            if (error.code === "ECONNRESET") return
            reject(error)
          })
          req.end()
        },
      ),
  )

const GO_ENDPOINTS = fs.readFileSync(path.resolve(import.meta.dirname, "../../../go/cli/endpoints.gen.go"), "utf8")

const declaredOutput = (operationId: string) => {
  const root = Output.document()

  return SchemaType.declareAt(Output.all(root).get(operationId)?.schema, root, Output.COMPONENTS)
}

const helpType = (operationId: string): string | undefined => {
  const found = new RegExp(`\\{ID: "${operationId.replaceAll(".", "\\.")}",.*?Returns: ("(?:[^"\\\\]|\\\\.)*")`).exec(
    GO_ENDPOINTS,
  )

  return found === null ? undefined : JSON.parse(found[1]!)
}

describe("an answer over SPILL_BYTES", () => {
  it.live("is written to a file when the caller prefers return=minimal, and returned whole otherwise", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const projectId = String(yield* projectOf(yield* makeRepository))
      const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: projectId }
      const title = "t".repeat(2_000)

      for (let index = 0; index < 40; index++)
        assert.strictEqual(
          (yield* call(layout.socket, "POST", "/api/issue", headers, JSON.stringify({ title }))).status,
          200,
        )

      const whole = yield* call(layout.socket, "GET", "/api/issue?limit=500", headers)
      assert.isAbove(whole.text.length, SPILL_BYTES)

      const small = yield* call(layout.socket, "GET", "/api/issue?limit=500", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      const spilled = JSON.parse(small.text)
      assert.strictEqual(small.status, 200)
      assert.strictEqual(spilled.truncated, true)
      assert.strictEqual(spilled.itemCount, 40)
      assert.strictEqual(spilled.byteCount, Buffer.byteLength(whole.text))
      assert.isTrue(spilled.outputFile.startsWith(layout.toolOutput))

      const again = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/issue?limit=500", { ...headers, [PREFER_HEADER]: MINIMAL_ANSWER }))
          .text,
      )

      assert.strictEqual(again.outputFile, spilled.outputFile)

      const sessionId = newSessionId()

      yield* Effect.flatMap(SessionStore.Service, (sessionStore) =>
        sessionStore.insertSession(
          {
            ...peerSession,
            id: sessionId,
            name: "asker",
            createdAt: 1000,
            lastActiveAt: 1000,
          },
          ProjectId.make(projectId),
          {},
        ),
      )

      const asAgent = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/issue?limit=500", {
          ...sessionHeaders({ sessionId, projectId }),
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })).text,
      )

      assert.strictEqual(path.dirname(asAgent.outputFile), path.join(layout.scratchpadDir(projectId), sessionId))
      const issueList = declaredOutput("issue.list")
      assert.strictEqual(spilled.outputType, issueList === undefined ? undefined : SchemaType.text(issueList))
      assert.strictEqual(spilled.outputType, helpType("issue.list"))
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(spilled.outputFile, "utf8")), JSON.parse(whole.text))

      const one = yield* call(layout.socket, "GET", "/api/issue?limit=1", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      assert.strictEqual(JSON.parse(one.text).data.length, 1)
    }).pipe(Effect.scoped, Effect.provide(served())),
  )

  it.live("leaves an event stream and an error unchanged when the caller prefers return=minimal", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [PREFER_HEADER]: MINIMAL_ANSWER }
      const stream = yield* firstEvent(layout.socket, "/api/event", headers)

      assert.strictEqual(stream.status, 200)
      assert.include(stream.type, "text/event-stream")
      assert.include(stream.text, "server.connected")
      assert.notInclude(stream.text, "truncated")

      const missing = yield* call(layout.socket, "GET", "/api/no-such", headers)
      assert.strictEqual(missing.status, 404)
      assert.notInclude(missing.text, "truncated")
    }).pipe(Effect.scoped, Effect.provide(served())),
  )

  it.live("from another machine is written on the caller's machine, where the caller can read it", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const onB = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: b.project }
      const title = "t".repeat(2_000)

      for (let index = 0; index < 15; index++)
        assert.strictEqual(
          (yield* call(b.layout.socket, "POST", "/api/issue", onB, JSON.stringify({ title }))).status,
          200,
        )

      const small = yield* call(a.layout.socket, "GET", "/api/issue?limit=500", {
        [PROTOCOL_HEADER]: String(PROTOCOL),
        [MACHINE_HEADER]: "mb",
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      const spilled = JSON.parse(small.text)
      assert.strictEqual(spilled.truncated, true)
      assert.strictEqual(spilled.itemCount, 15)
      assert.isTrue(spilled.outputFile.startsWith(a.layout.toolOutput))
      assert.strictEqual(JSON.parse(fs.readFileSync(spilled.outputFile, "utf8")).data.length, 15)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.live("from another machine over TCP is written on the caller's machine, as on the Unix socket", () =>
    Effect.gen(function* () {
      const tcpReady = yield* Deferred.make<TcpListener.Endpoint>()
      const { a, b } = yield* twoMachines({ servedA: servedWithTcp(tcpReady) })
      const tcp = yield* Deferred.await(tcpReady)
      const onB = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: b.project }
      const title = "t".repeat(2_000)

      for (let index = 0; index < 15; index++)
        assert.strictEqual(
          (yield* call(b.layout.socket, "POST", "/api/issue", onB, JSON.stringify({ title }))).status,
          200,
        )

      const small = yield* tcpCall(tcp.port, "GET", "/api/issue?limit=500", {
        [AUTHORIZATION_HEADER]: bearer(tcp.token),
        [PROTOCOL_HEADER]: String(PROTOCOL),
        [MACHINE_HEADER]: "mb",
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      const spilled = JSON.parse(small.text)
      assert.strictEqual(small.status, 200, small.text.slice(0, 200))
      assert.strictEqual(spilled.truncated, true)
      assert.strictEqual(spilled.itemCount, 15)
      assert.isTrue(spilled.outputFile.startsWith(a.layout.toolOutput))
      assert.strictEqual(JSON.parse(fs.readFileSync(spilled.outputFile, "utf8")).data.length, 15)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

describe("an operation's output type", () => {
  it.live("reads the same in --help, in the CodeMode declarations and in the spilled answer of that operation", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const projectId = String(yield* projectOf(yield* makeRepository))
      const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: projectId }

      fs.mkdirSync(layout.codemodeFolder(projectId), { recursive: true })
      fs.writeFileSync(path.join(layout.codemodeFolder(projectId), "a.js"), "return 1")

      for (let index = 0; index < 15; index++) {
        const automation = {
          name: `${index}-${"n".repeat(2_000)}`,
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", codeFile: "a.js" },
        }

        const created = yield* call(layout.socket, "POST", "/api/automation", headers, JSON.stringify(automation))
        assert.strictEqual(created.status, 200, created.text)
      }

      const spilled = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/automation?limit=500", {
          ...headers,
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })).text,
      )

      const declarations: string = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/experimental/codemode/declarations", headers)).text,
      ).declarations

      const stated = declaredOutput("automation.list")
      assert.isDefined(stated)
      assert.strictEqual(helpType("automation.list"), spilled.outputType)
      assert.strictEqual(SchemaType.text(stated!), spilled.outputType)
      assert.include(declarations, `automation_list(`)
      assert.include(declarations, `Promise<${stated?.type}>;`)

      for (const declaration of stated?.declarations ?? []) assert.include(declarations, declaration)
    }).pipe(Effect.scoped, Effect.provide(served())),
  )
})
