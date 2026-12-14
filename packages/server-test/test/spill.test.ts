import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { testLayer } from "@vibest/cli/fakes/fakes"
import { peerRow, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { httpServer, services } from "@vibest/cli/vibestd/platform.bun"
import { projectOf } from "@vibest/core/fakes/directory"
import { CLAUDE } from "@vibest/core/fakes/harnesses"
import { newSessionId } from "@vibest/core/fakes/ids"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Project } from "@vibest/core/project"
import { SessionStore } from "@vibest/core/session/store"
import { Output } from "@vibest/protocol/output"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { GO_ENDPOINTS } from "@vibest/protocol/script/contract"
import {
  AUTHORIZATION_HEADER,
  bearer,
  ENVIRONMENT_ID_HEADER,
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
import { SchemaType } from "@vibest/util/schema-type"
import { Deferred, Effect, Layer } from "effect"

import { httpRequest as call, servedWithTcp } from "./http-fixture.ts"

const served = () =>
  Server.layer.pipe(
    Layer.provide(Layer.unwrap(Effect.map(Layout, (layout) => httpServer(layout.socket)))),
    Layer.provideMerge(Project.layer),
    Layer.provideMerge(testLayer({ harnesses: [CLAUDE] })),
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

const endpoints = fs.readFileSync(GO_ENDPOINTS, "utf8")

const declaredOutput = (operationId: string) => {
  const root = Output.document()

  return SchemaType.declareAt(Output.all(root).get(operationId)?.schema, root, Output.COMPONENTS)
}

const helpType = (operationId: string): string | undefined => {
  const found = new RegExp(`\\{ID: "${operationId.replaceAll(".", "\\.")}",.*?Returns: ("(?:[^"\\\\]|\\\\.)*")`).exec(
    endpoints,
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
      assert.isAbove(whole.body.length, SPILL_BYTES)

      const small = yield* call(layout.socket, "GET", "/api/issue?limit=500", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      const spilled = JSON.parse(small.body)
      assert.strictEqual(small.status, 200)
      assert.strictEqual(spilled.truncated, true)
      assert.strictEqual(spilled.itemCount, 40)
      assert.strictEqual(spilled.byteCount, Buffer.byteLength(whole.body))
      assert.isTrue(spilled.outputFile.startsWith(layout.toolOutput))

      const again = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/issue?limit=500", { ...headers, [PREFER_HEADER]: MINIMAL_ANSWER }))
          .body,
      )

      assert.strictEqual(again.outputFile, spilled.outputFile)

      const sessionId = newSessionId()

      yield* Effect.flatMap(SessionStore.Service, (sessionStore) =>
        sessionStore.insertSession(
          peerRow(sessionId, { name: "asker", createdAt: 1000, lastActiveAt: 1000 }),
          ProjectId.make(projectId),
          {},
        ),
      )

      const secret = "synthetic-registered-value"
      const set = yield* call(layout.socket, "PUT", "/api/secret/test-key", headers, JSON.stringify({ value: secret }))
      assert.strictEqual(set.status, 204, set.body)
      const added = yield* call(layout.socket, "POST", "/api/issue", headers, JSON.stringify({ title: secret }))
      assert.strictEqual(added.status, 200, added.body)
      const registered = yield* call(layout.socket, "GET", "/api/issue?limit=500", headers)
      assert.include(registered.body, secret)

      const user = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/issue?limit=500", { ...headers, [PREFER_HEADER]: MINIMAL_ANSWER }))
          .body,
      )

      assert.strictEqual(path.dirname(user.outputFile), layout.toolOutput)
      assert.notStrictEqual(user.outputFile, spilled.outputFile)
      const saved = fs.readFileSync(user.outputFile, "utf8")
      assert.include(saved, "<vibest-secret:test-key>")
      assert.notInclude(saved, secret)

      const asAgent = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/issue?limit=500", {
          ...sessionHeaders({ sessionId, projectId }),
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })).body,
      )

      assert.strictEqual(path.dirname(asAgent.outputFile), path.join(layout.scratchpadDir(projectId), sessionId))
      assert.notStrictEqual(asAgent.outputFile, user.outputFile)
      assert.strictEqual(fs.readFileSync(asAgent.outputFile, "utf8"), saved)
      assert.strictEqual(fs.readFileSync(user.outputFile, "utf8"), saved)
      const issueList = declaredOutput("issue.list")
      assert.strictEqual(spilled.outputType, issueList === undefined ? undefined : SchemaType.text(issueList))
      assert.strictEqual(spilled.outputType, helpType("issue.list"))
      const original = fs.readFileSync(spilled.outputFile, "utf8")
      assert.deepStrictEqual(JSON.parse(original), JSON.parse(whole.body))
      assert.strictEqual(original, whole.body)

      const one = yield* call(layout.socket, "GET", "/api/issue?limit=1", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      assert.strictEqual(JSON.parse(one.body).data.length, 1)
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
      assert.notInclude(missing.body, "truncated")
    }).pipe(Effect.scoped, Effect.provide(served())),
  )

  for (const via of ["unix", "tcp"] as const)
    it.live(`from a peer over ${via} spills only on the caller and preserves the peer's redacted bytes`, () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<TcpListener.Endpoint>()

        const { a, b } = yield* twoMachines(
          via === "unix" ? {} : { servedA: (options) => servedWithTcp(options, ready) },
        )

        const tcp = via === "tcp" ? yield* Deferred.await(ready) : undefined
        const onB = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: b.project }
        const secret = "test-value-known-only-on-the-peer"
        const title = secret + "é".repeat(900)
        yield* b.cli(
          b.raw["server.secret"]["secret.set"]({ params: { secret: "peer-key" }, payload: { value: secret } }),
        )

        for (let index = 0; index < 15; index++)
          assert.strictEqual(
            (yield* call(b.layout.socket, "POST", "/api/issue", onB, JSON.stringify({ title }))).status,
            200,
          )

        const destination = tcp?.port ?? a.layout.socket

        const headers = {
          ...(tcp !== undefined && { [AUTHORIZATION_HEADER]: bearer(tcp.token) }),
          [PROTOCOL_HEADER]: String(PROTOCOL),
          [ENVIRONMENT_ID_HEADER]: b.id,
        }

        const url = "/api/issue/?limit=500"
        const whole = yield* call(destination, "GET", url, headers)
        assert.strictEqual(whole.status, 200)
        assert.include(whole.body, "<vibest-secret:peer-key>")
        assert.notInclude(whole.body, secret)
        const small = yield* call(destination, "GET", url, { ...headers, [PREFER_HEADER]: MINIMAL_ANSWER })
        const spilled = JSON.parse(small.body)
        assert.strictEqual(small.status, 200, small.body.slice(0, 200))
        assert.strictEqual(spilled.truncated, true)
        assert.strictEqual(spilled.itemCount, 15)
        assert.isTrue(spilled.outputFile.startsWith(a.layout.toolOutput))
        assert.strictEqual(spilled.byteCount, Buffer.byteLength(whole.body))
        assert.deepStrictEqual(fs.readFileSync(spilled.outputFile), Buffer.from(whole.body))
        assert.strictEqual(JSON.parse(whole.body).data.length, 15)
        assert.isFalse(fs.existsSync(b.layout.toolOutput))
      }).pipe(Effect.scoped, Effect.provide(services)),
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
        assert.strictEqual(created.status, 200, created.body)
      }

      const spilled = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/automation?limit=500", {
          ...headers,
          [PREFER_HEADER]: MINIMAL_ANSWER,
        })).body,
      )

      const declarations: string = JSON.parse(
        (yield* call(layout.socket, "GET", "/api/experimental/codemode/declarations", headers)).body,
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
