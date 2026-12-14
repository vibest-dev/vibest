import crypto from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path, Stream } from "effect"

import { RexConnector } from "../../src/client.ts"
import * as RexNode from "../../src/node.ts"
import { make } from "../../src/terminal-runtime.ts"

const connect = (socket: string) =>
  RexConnector.pipe(
    Effect.flatMap((connector) => connector.connect(socket)),
    Effect.provide(RexNode.layer),
  )

const OPCODE = { continuation: 0, text: 1, close: 8, ping: 9, pong: 10 } as const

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

interface ClientMessage {
  readonly opcode: number
  readonly data: Buffer
  readonly masked: boolean
  readonly lengthCode: number
}

const messageReader = () => {
  let buffer = Buffer.alloc(0)
  let fragments: Array<Buffer> = []
  let fragmentOpcode = 0

  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    const messages: Array<ClientMessage> = []

    for (;;) {
      if (buffer.length < 2) return messages
      const first = buffer[0] ?? 0
      const lengthCode = (buffer[1] ?? 0) & 0x7f
      const masked = ((buffer[1] ?? 0) & 0x80) !== 0
      const extended = Math.min({ 126: 2, 127: 8 }[lengthCode] ?? 0, 6)
      const at = 2 + (lengthCode === 127 ? 8 : extended)

      if (buffer.length < at) return messages
      const length = extended === 0 ? lengthCode : buffer.readUIntBE(at - extended, extended)

      const start = at + (masked ? 4 : 0)

      if (buffer.length < start + length) return messages
      const mask = buffer.subarray(at, start)
      const data = Buffer.from(buffer.subarray(start, start + length)).map((byte, i) => byte ^ (mask[i % 4] ?? 0))
      buffer = buffer.subarray(start + length)
      const opcode = first & 0x0f

      if (opcode >= OPCODE.close) {
        messages.push({ opcode, data: Buffer.from(data), masked, lengthCode })
        continue
      }

      if (opcode !== OPCODE.continuation) fragmentOpcode = opcode
      fragments.push(Buffer.from(data))

      if ((first & 0x80) !== 0) {
        messages.push({ opcode: fragmentOpcode, data: Buffer.concat(fragments), masked, lengthCode })
        fragments = []
      }
    }
  }
}

const welcomeFrame = (revision: number) =>
  serverFrame(
    OPCODE.text,
    Buffer.from(JSON.stringify({ type: "welcome", protocol: "rex.control.v1", api_server_revision: revision })),
  )

const listening = (make: () => net.Server) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly socket: string; readonly server: net.Server }>((resume) => {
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

const acceptOf = (request: string) =>
  crypto
    .createHash("sha1")
    .update(`${/Sec-WebSocket-Key: (\S+)/i.exec(request)?.[1] ?? ""}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64")

const upgradeHead = (accept: string) =>
  `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: rex.control.v1\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`

const rawServer = (
  answer: (conn: net.Socket, accept: string) => void,
  onMessage = (_conn: net.Socket, _m: ClientMessage) => {},
) =>
  Effect.gen(function* () {
    const received: Array<ClientMessage> = []

    const { socket } = yield* listening(() =>
      net.createServer((conn) => {
        let read: ReturnType<typeof messageReader> | undefined
        conn.on("error", () => {})
        conn.on("data", (data) => {
          if (read !== undefined) {
            for (const message of read(Buffer.from(data))) {
              received.push(message)
              onMessage(conn, message)
            }

            return
          }

          read = messageReader()
          answer(conn, acceptOf(data.toString()))
        })
      }),
    )

    return { socket, received }
  })

const welcomed = (conn: net.Socket, accept: string) =>
  conn.write(Buffer.concat([Buffer.from(upgradeHead(accept)), welcomeFrame(31)]))

describe("rex.control.v1 framing", () => {
  it.live("sends masked client frames of every length class with their exact bytes", () =>
    Effect.gen(function* () {
      const sizes = [125, 126, 65_535, 65_536, 70_000]

      const { socket, received } = yield* rawServer(welcomed, (conn, message) => {
        if (message.opcode !== OPCODE.text) return
        const { type, id } = JSON.parse(message.data.toString())

        if (type === "request")
          conn.write(serverFrame(OPCODE.text, Buffer.from(JSON.stringify({ type: "response", id }))))
      })

      const connection = yield* connect(socket)

      const expected = yield* Effect.forEach(sizes, (size, i) => {
        const shell = JSON.stringify({ type: "request", id: `vibest-${i + 1}`, method: "m", payload: { p: "" } })
        const payload = { p: "x".repeat(size - shell.length) }

        return connection
          .call("m", payload)
          .pipe(Effect.as(JSON.stringify({ type: "request", id: `vibest-${i + 1}`, method: "m", payload })))
      })

      const requests = received.filter((m) => m.opcode === OPCODE.text).slice(1)
      assert.deepStrictEqual(
        requests.map((m) => m.data.toString()),
        expected,
      )
      assert.deepStrictEqual(
        requests.map((m) => [m.data.length, m.lengthCode, m.masked]),
        [
          [125, 125, true],
          [126, 126, true],
          [65_535, 126, true],
          [65_536, 127, true],
          [70_000, 127, true],
        ],
      )
    }).pipe(Effect.scoped),
  )

  it.live("answers an empty ping with a masked empty pong", () =>
    Effect.gen(function* () {
      const { socket, received } = yield* rawServer((conn, accept) => {
        welcomed(conn, accept)
        conn.write(serverFrame(OPCODE.ping, Buffer.alloc(0)))
      })

      yield* connect(socket)
      yield* Effect.sleep("100 millis")
      const pong = received.find((m) => m.opcode === OPCODE.pong)
      assert.deepStrictEqual(pong && [pong.data.length, pong.lengthCode, pong.masked], [0, 0, true])
    }).pipe(Effect.scoped),
  )

  it.live("receives server messages of every length class, delivered one byte at a time", () =>
    Effect.gen(function* () {
      const payloads = [125, 126, 65_535, 65_536, 70_000].map((size) => "x".repeat(size))

      const { socket } = yield* rawServer((conn, accept) => {
        welcomed(conn, accept)

        for (const payload of payloads) {
          const frame = serverFrame(OPCODE.text, Buffer.from(JSON.stringify({ type: "event", payload })))

          for (let i = 0; i < frame.length; i += payload.length > 1000 ? 997 : 1)
            conn.write(frame.subarray(i, i + (payload.length > 1000 ? 997 : 1)))
        }
      })

      const connection = yield* connect(socket)
      const pushed = yield* connection.pushed.pipe(Stream.take(payloads.length), Stream.runCollect)
      assert.deepStrictEqual(
        pushed,
        payloads.map((payload) => ({ type: "event", payload })),
      )
    }).pipe(Effect.scoped),
  )

  it.live("joins a fragmented server message and answers a ping sent between its fragments", () =>
    Effect.gen(function* () {
      const message = JSON.stringify({ type: "event", payload: "hello" })

      const { socket, received } = yield* rawServer((conn, accept) => {
        welcomed(conn, accept)
        conn.write(
          Buffer.concat([
            serverFrame(OPCODE.text, Buffer.from(message.slice(0, 10)), false),
            serverFrame(OPCODE.ping, Buffer.from("p")),
            serverFrame(OPCODE.continuation, Buffer.from(message.slice(10)), true),
          ]),
        )
      })

      const connection = yield* connect(socket)
      const pushed = yield* connection.pushed.pipe(Stream.take(1), Stream.runCollect)
      assert.deepStrictEqual(pushed, [{ type: "event", payload: "hello" }])

      const pong = received.find((m) => m.opcode === OPCODE.pong)
      assert.deepStrictEqual(pong && [pong.data.toString(), pong.masked], ["p", true])
    }).pipe(Effect.scoped),
  )

  it.live("accepts an upgrade only with the matching Sec-WebSocket-Accept, also when its head arrives in pieces", () =>
    Effect.gen(function* () {
      const right = yield* rawServer(welcomed)
      assert.strictEqual((yield* connect(right.socket)).revision, 31)

      const split = yield* rawServer((conn, accept) => {
        const head = upgradeHead(accept)
        conn.write(head.slice(0, 20))
        setTimeout(() => conn.write(Buffer.concat([Buffer.from(head.slice(20)), welcomeFrame(31)])), 30)
      })

      assert.strictEqual((yield* connect(split.socket)).revision, 31)

      const wrong = yield* rawServer((conn) => welcomed(conn, "wrong"))
      const refused = yield* connect(wrong.socket).pipe(Effect.flip)
      assert.deepStrictEqual(
        [refused.code, refused.message],
        ["unreachable", `${wrong.socket}: the server answered with a wrong Sec-WebSocket-Accept`],
      )
    }).pipe(Effect.scoped),
  )

  it.live("reports a refused upgrade with the server's own status line, and a missing socket, as unreachable", () =>
    Effect.gen(function* () {
      const busy = yield* rawServer((conn) => conn.end("HTTP/1.1 503 Rex maintenance\r\nContent-Length: 0\r\n\r\n"))
      const refused = yield* connect(busy.socket).pipe(Effect.flip)
      assert.deepStrictEqual(
        [refused.code, refused.message],
        ["unreachable", `${busy.socket}: HTTP/1.1 503 Rex maintenance`],
      )

      const missing = path.join(os.tmpdir(), `vb rex-missing-${process.pid}`, "s.sock")
      const absent = yield* connect(missing).pipe(Effect.flip)
      assert.deepStrictEqual(
        [absent.code, absent.message],
        ["unreachable", `${missing}: An error occurred during Open`],
      )
    }).pipe(Effect.scoped),
  )

  it.live("refuses a 101 without Connection: Upgrade, without Upgrade: websocket, or without the subprotocol", () =>
    Effect.gen(function* () {
      for (const [dropped, reason] of [
        ["Connection: Upgrade", "HTTP/1.1 101 Switching Protocols"],
        ["Upgrade: websocket", "HTTP/1.1 101 Switching Protocols"],
        ["Sec-WebSocket-Protocol: rex.control.v1", "An error occurred during Open"],
      ]) {
        const { socket } = yield* rawServer((conn, accept) =>
          conn.write(Buffer.concat([Buffer.from(upgradeHead(accept).replace(`${dropped}\r\n`, "")), welcomeFrame(31)])),
        )

        const refused = yield* connect(socket).pipe(Effect.flip)
        assert.deepStrictEqual([refused.code, refused.message], ["unreachable", `${socket}: ${reason}`], dropped)
      }
    }).pipe(Effect.scoped),
  )
})

const fakeServer = (revision: number, closeAfterWelcome = false) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly socket: string; readonly server: net.Server; readonly hellos: Array<string> }>(
      (resume) => {
        const hellos: Array<string> = []
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vbrex-"))
        const socket = path.join(dir, "s.sock")

        const server = net.createServer((conn) => {
          let upgraded = false
          const read = messageReader()
          conn.on("data", (data) => {
            if (upgraded) {
              for (const message of read(Buffer.from(data))) hellos.push(Buffer.from(message.data).toString())
              conn.write(
                serverFrame(
                  OPCODE.text,
                  Buffer.from(
                    JSON.stringify({ type: "welcome", protocol: "rex.control.v1", api_server_revision: revision }),
                  ),
                ),
              )

              if (closeAfterWelcome) conn.write(serverFrame(OPCODE.close, Buffer.alloc(0)))

              return
            }

            const key = /Sec-WebSocket-Key: (\S+)/.exec(data.toString())?.[1] ?? ""

            const accept = crypto
              .createHash("sha1")
              .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
              .digest("base64")

            upgraded = true
            conn.write(
              `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: rex.control.v1\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
            )
          })
        })

        server.listen(socket, () => resume(Effect.succeed({ socket, server, hellos })))
      },
    ),
    ({ socket, server }) =>
      Effect.sync(() => {
        server.close()
        fs.rmSync(path.dirname(socket), { recursive: true, force: true })
      }),
  )

describe("runtime-rex against a Rex server older than API revision 31", () => {
  it.live("reports blocked with a restart hint and refuses to open", () =>
    Effect.gen(function* () {
      const { socket } = yield* fakeServer(11)

      const runtime = yield* make({ socket, shell: "/bin/sh" }).pipe(
        Effect.provide(RexNode.layer),
        Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
        Effect.provide(Path.layer),
      )

      const first = yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "runtime" && event.status.status !== "offline"),
        Stream.runHead,
      )

      const status = Option.isSome(first) && first.value.type === "runtime" ? first.value.status : undefined
      assert.strictEqual(status?.status, "blocked")

      if (status?.status === "blocked") assert.match(status.reason, /revision 11.*restart Rex Server/)

      const opened = yield* runtime
        .open({ directory: "/tmp", cwd: "/tmp", launch: { argv: [], env: {} }, label: "x" })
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
