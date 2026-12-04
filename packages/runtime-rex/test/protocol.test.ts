import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { connect } from "../src/client.ts"
import { make } from "../src/terminal-runtime.ts"

const fakeServer = (revision: number, closeAfterWelcome = false) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const hellos: Array<string> = []
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vbrex-"))
      const socket = path.join(dir, "s.sock")

      const server = Bun.serve({
        unix: socket,
        fetch: (request, bun) =>
          bun.upgrade(request, { headers: { "Sec-WebSocket-Protocol": "rex.control.v1" } })
            ? undefined
            : new Response("no upgrade", { status: 400 }),
        websocket: {
          message: (ws, message) => {
            hellos.push(String(message))
            ws.send(JSON.stringify({ type: "welcome", protocol: "rex.control.v1", api_server_revision: revision }))

            if (closeAfterWelcome) ws.close()
          },
        },
      })

      return { socket, server, hellos }
    }),
    ({ socket, server }) =>
      Effect.sync(() => {
        void server.stop(true)
        fs.rmSync(path.dirname(socket), { recursive: true, force: true })
      }),
  )

describe("runtime-rex against a Rex server older than API revision 18", () => {
  it.live("reports blocked with a restart hint and refuses to open", () =>
    Effect.gen(function* () {
      const { socket } = yield* fakeServer(11)

      const runtime = yield* make({
        connect: connect(socket),
        socket,
        scope: yield* Effect.scope,
        shell: "/bin/sh",
      })

      const status = yield* runtime.status()
      assert.strictEqual(status.status, "blocked")

      if (status.status === "blocked") assert.match(status.reason, /revision 11.*restart Rex Server/)

      const opened = yield* runtime
        .open({ project: "/tmp", cwd: "/tmp", launch: { argv: [], env: {} }, label: "x" })
        .pipe(Effect.flip)

      assert.strictEqual(opened.code, "incompatible")
    }).pipe(Effect.scoped),
  )
})

describe("a rex.control.v1 connection", () => {
  it.live("asks for API revision 18 in its hello, so Rex pages large replies", () =>
    Effect.gen(function* () {
      const { socket, hellos } = yield* fakeServer(18)
      yield* connect(socket)
      assert.strictEqual(JSON.parse(hellos[0] ?? "{}").api_revision, 18)
    }).pipe(Effect.scoped),
  )

  it.live("fails a call at once with unreachable after the server closed the connection", () =>
    Effect.gen(function* () {
      const { socket } = yield* fakeServer(18, true)
      const connection = yield* connect(socket)
      yield* Effect.sleep("200 millis")

      const failed = yield* connection.call("server.version", {}).pipe(Effect.flip, Effect.timeout("2 seconds"))

      assert.strictEqual(failed.code, "unreachable")
    }).pipe(Effect.scoped),
  )
})
