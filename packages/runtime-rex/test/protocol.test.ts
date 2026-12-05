import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"

import * as NodeWS from "@effect/platform-node-shared/NodeWS"
import { assert, describe, it } from "@effect/vitest"
import { Effect, type Schema, Stream } from "effect"

import { connect } from "../src/client.ts"
import { make } from "../src/terminal-runtime.ts"

const OPCODE = { continuation: 0, text: 1, ping: 9, pong: 10 } as const

const serverFrame = (opcode: number, payload: Uint8Array, fin = true) => {
  const length = payload.length

  const head =
    length < 126
      ? Buffer.from([(fin ? 0x80 : 0) | opcode, length])
      : length < 65_536
        ? Buffer.from([(fin ? 0x80 : 0) | opcode, 126, length >> 8, length & 0xff])
        : Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, 127]), Buffer.alloc(8)])

  if (length >= 65_536) head.writeBigUInt64BE(BigInt(length), 2)

  return Buffer.concat([head, payload])
}

const textFrame = (message: Schema.JsonObject) => serverFrame(OPCODE.text, Buffer.from(JSON.stringify(message)))

const welcome = (revision: number) => ({ type: "welcome", protocol: "rex.control.v1", api_server_revision: revision })

const listening = <S extends net.Server>(make: () => S) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly socket: string; readonly server: S }>((resume) => {
      const socket = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vb rex-")), "s.sock")
      const server = make()
      server.listen(socket, () => resume(Effect.succeed({ socket, server })))
    }),
    ({ socket, server }) =>
      Effect.sync(() => {
        server.close()
        fs.rmSync(path.dirname(socket), { recursive: true, force: true })
      }),
  )

const rawServer = (answer: (conn: net.Socket, accept: string) => void) =>
  Effect.gen(function* () {
    const received: Array<Buffer> = []

    const { socket } = yield* listening(() =>
      net.createServer((conn) => {
        let upgraded = false
        conn.on("data", (data) => {
          if (upgraded) return void received.push(Buffer.from(data))
          const key = /Sec-WebSocket-Key: (\S+)/i.exec(data.toString())?.[1] ?? ""

          const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")

          upgraded = true
          answer(conn, accept)
        })
      }),
    )

    return { socket, received: () => Buffer.concat(received) }
  })

const upgradeHead = (accept: string) =>
  Buffer.from(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: rex.control.v1\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  )

const writeInPieces = (conn: net.Socket, bytes: Buffer, piece: number) => {
  for (let i = 0; i < bytes.length; i += piece) conn.write(bytes.subarray(i, i + piece))
}

describe("rex.control.v1 framing", () => {
  it.live("receives server messages of every length class, delivered one byte at a time", () =>
    Effect.gen(function* () {
      const sizes = [125, 126, 65_535, 65_536, 70_000]
      const overhead = JSON.stringify({ type: "event", payload: "" }).length

      const { socket } = yield* rawServer((conn, accept) => {
        conn.write(Buffer.concat([upgradeHead(accept), textFrame(welcome(31))]))

        for (const size of sizes) {
          const frame = textFrame({ type: "event", payload: "x".repeat(size - overhead) })
          writeInPieces(conn, frame, size > 1000 ? 997 : 1)
        }
      })

      const connection = yield* connect(socket)
      const pushed = yield* connection.pushed.pipe(Stream.take(sizes.length), Stream.runCollect)

      assert.deepStrictEqual(
        pushed.map((p) => JSON.stringify(p).length),
        sizes,
      )
    }).pipe(Effect.scoped),
  )

  it.live("joins a fragmented server message and answers a ping sent between its fragments", () =>
    Effect.gen(function* () {
      const message = JSON.stringify({ type: "event", payload: "hello" })

      const { socket, received } = yield* rawServer((conn, accept) => {
        conn.write(
          Buffer.concat([
            upgradeHead(accept),
            textFrame(welcome(31)),
            serverFrame(OPCODE.text, Buffer.from(message.slice(0, 10)), false),
            serverFrame(OPCODE.ping, Buffer.from("p")),
            serverFrame(OPCODE.continuation, Buffer.from(message.slice(10)), true),
          ]),
        )
      })

      const connection = yield* connect(socket)
      const pushed = yield* connection.pushed.pipe(Stream.take(1), Stream.runCollect)
      assert.deepStrictEqual(pushed, [{ type: "event", payload: "hello" }])

      const bytes = received()
      const pong = bytes.findIndex((byte, i) => byte === (0x80 | OPCODE.pong) && bytes[i + 1] === (0x80 | 1))
      assert.isAtLeast(pong, 0, "the client answered the ping with a masked pong")
      assert.strictEqual(String.fromCharCode((bytes[pong + 6] ?? 0) ^ (bytes[pong + 2] ?? 0)), "p")
    }).pipe(Effect.scoped),
  )

  it.live("accepts an upgrade only with the matching Sec-WebSocket-Accept and keeps the bytes after it", () =>
    Effect.gen(function* () {
      const right = yield* rawServer((conn, accept) =>
        conn.write(Buffer.concat([upgradeHead(accept), textFrame(welcome(31))])),
      )

      assert.strictEqual((yield* connect(right.socket)).revision, 31)

      const wrong = yield* rawServer((conn) =>
        conn.write(Buffer.concat([upgradeHead("wrong"), textFrame(welcome(31))])),
      )

      const refused = yield* connect(wrong.socket).pipe(Effect.flip)
      assert.strictEqual(refused.code, "unreachable")
    }).pipe(Effect.scoped),
  )
})

const fakeServer = (revision: number, closeAfterWelcome = false) =>
  Effect.gen(function* () {
    const hellos: Array<string> = []

    const { socket } = yield* listening(() => {
      const server = http.createServer()
      new NodeWS.WebSocketServer({ server }).on("connection", (ws) =>
        ws.on("message", (data) => {
          hellos.push(String(data))
          ws.send(JSON.stringify(welcome(revision)))

          if (closeAfterWelcome) ws.close()
        }),
      )

      return server
    })

    return { socket, hellos }
  })

describe("runtime-rex against a Rex server older than API revision 31", () => {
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
  it.live("asks for API revision 31 in its hello, so Rex pages large replies", () =>
    Effect.gen(function* () {
      const { socket, hellos } = yield* fakeServer(31)
      yield* connect(socket)
      assert.strictEqual(JSON.parse(hellos[0] ?? "{}").api_revision, 31)
    }).pipe(Effect.scoped),
  )

  it.live("fails a call at once with unreachable after the server closed the connection", () =>
    Effect.gen(function* () {
      const { socket } = yield* fakeServer(31, true)
      const connection = yield* connect(socket)
      yield* Effect.sleep("200 millis")

      const failed = yield* connection.call("server.version", {}).pipe(Effect.flip, Effect.timeout("2 seconds"))

      assert.strictEqual(failed.code, "unreachable")
    }).pipe(Effect.scoped),
  )
})
