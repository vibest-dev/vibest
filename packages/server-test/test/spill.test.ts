import fs from "node:fs"
import http from "node:http"

import { assert, describe, it } from "@effect/vitest"
import { Project } from "@vibest/core/project"
import { MINIMAL_ANSWER, PREFER_HEADER, PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import { SPILL_BYTES } from "@vibest/schema/spill"
import { PROTOCOL } from "@vibest/schema/version"
import * as Server from "@vibest/server/server"
import { CLAUDE, makeRepository, projectOf, testLayer } from "@vibest/testkit/fakes"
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
      assert.include(spilled.outputType, "type IssueInfo = {")
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(spilled.outputFile, "utf8")), JSON.parse(whole.text))

      const one = yield* call(layout.socket, "GET", "/api/issue?limit=1", {
        ...headers,
        [PREFER_HEADER]: MINIMAL_ANSWER,
      })

      assert.strictEqual(JSON.parse(one.text).data.length, 1)
    }).pipe(Effect.scoped, Effect.provide(served())),
  )
})
