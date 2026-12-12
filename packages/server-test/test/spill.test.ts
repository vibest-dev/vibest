import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Project } from "@vibest/core/project"
import { Output } from "@vibest/protocol/output"
import { MACHINE_HEADER, MINIMAL_ANSWER, PREFER_HEADER, PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import { SPILL_BYTES } from "@vibest/schema/spill"
import { PROTOCOL } from "@vibest/schema/version"
import * as Server from "@vibest/server/server"
import { CLAUDE, makeRepository, projectOf, testLayer } from "@vibest/testkit/fakes"
import { twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, Layer } from "effect"

const served = () =>
  Server.layer.pipe(
    Layer.provide(Layer.unwrap(Effect.map(Layout, (layout) => Platform.httpServer(layout.socket)))),
    Layer.provideMerge(Project.layer),
    Layer.provideMerge(testLayer({ harnesses: [CLAUDE] })),
  )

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

const GO_ENDPOINTS = fs.readFileSync(path.resolve(import.meta.dirname, "../../../go/cli/endpoints.gen.go"), "utf8")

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
      assert.isTrue(spilled.outputFile.startsWith(layout.scratchpadDir(projectId)))
      assert.strictEqual(spilled.outputType, Output.ofApi().get("issue.list")?.type)
      assert.strictEqual(spilled.outputType, helpType("issue.list"))
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(spilled.outputFile, "utf8")), JSON.parse(whole.text))

      const one = yield* call(layout.socket, "GET", "/api/issue?limit=1", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      assert.strictEqual(JSON.parse(one.text).data.length, 1)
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
})

describe("an operation's output type", () => {
  it.live("reads the same in --help, in the CodeMode declarations and in a spilled answer", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const projectId = String(yield* projectOf(yield* makeRepository))
      const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [PROJECT_HEADER]: projectId }
      const answer = yield* call(layout.socket, "GET", "/api/codemode/declarations", headers)
      const declarations: string = JSON.parse(answer.text).declarations

      for (const operationId of ["session.list", "session.get", "harness.models", "agent.list"]) {
        const stated = Output.ofApi().get(operationId)
        assert.isDefined(stated?.output)
        assert.strictEqual(helpType(operationId), stated?.type)
        assert.include(declarations, `Promise<${stated?.output?.type}>;`)

        for (const declaration of stated?.output?.declarations ?? []) assert.include(declarations, declaration)
      }
    }).pipe(Effect.scoped, Effect.provide(served())),
  )
})
