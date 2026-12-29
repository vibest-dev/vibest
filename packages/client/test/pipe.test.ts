import stream from "node:stream"

import { assert, describe, it } from "@effect/vitest"
import { connectPipe } from "@vibest/client/connect-pipe"
import { stdioSocket } from "@vibest/client/pipe"
import { Effect, Fiber, Predicate } from "effect"
import { TestClock } from "effect/testing"

describe("multiplexed HTTP pipe handshake", () => {
  it.effect("fails fast with PipeIncompatible when a legacy peer sends non-HTTP bytes", () =>
    Effect.gen(function* () {
      const c2s = new stream.PassThrough()
      c2s.resume()
      const s2c = new stream.PassThrough()
      s2c.write('{"jsonrpc":"2.0","id":"1","result":{}}\n')

      const sock = yield* stdioSocket({
        writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
        readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
      })

      const failed = yield* Effect.flip(connectPipe(sock))
      assert.isTrue(Predicate.isTagged(failed, "PipeIncompatible"))
    }).pipe(Effect.scoped),
  )

  it.effect("names what the peer printed before the handshake", () =>
    Effect.gen(function* () {
      const c2s = new stream.PassThrough()
      c2s.resume()
      const s2c = new stream.PassThrough()
      s2c.write("Last login: Mon\nVBHTTP01")

      const sock = yield* stdioSocket({
        writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
        readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
      })

      const failed = yield* Effect.flip(connectPipe(sock))
      assert.include(failed.message, 'printed "Last login: Mon\\nVBHTTP01" before the vibest handshake')
    }).pipe(Effect.scoped),
  )

  it.effect("shows at most 120 bytes of it, with DEL, C1 and bidi controls escaped", () =>
    Effect.gen(function* () {
      const c2s = new stream.PassThrough()
      c2s.resume()
      const s2c = new stream.PassThrough()
      s2c.write(`\u{7f}\u{85}\u{202e}${"x".repeat(200)}`)

      const sock = yield* stdioSocket({
        writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
        readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
      })

      const failed = yield* Effect.flip(connectPipe(sock))
      assert.include(failed.message, `printed "\\u007f\\u0085\\u202e${"x".repeat(114)}" before`)
    }).pipe(Effect.scoped),
  )

  it.effect("fails fast with PipeIncompatible when a peer closes stdout before handshake", () =>
    Effect.gen(function* () {
      const c2s = new stream.PassThrough()
      c2s.resume()
      const s2c = new stream.PassThrough()
      s2c.end()

      const sock = yield* stdioSocket({
        writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
        readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
      })

      const failed = yield* Effect.flip(connectPipe(sock))
      assert.isTrue(Predicate.isTagged(failed, "PipeIncompatible"))
    }).pipe(Effect.scoped),
  )

  it.effect("a peer silent past the handshake time is a slow line, not an incompatible one", () =>
    Effect.gen(function* () {
      const c2s = new stream.PassThrough()
      c2s.resume()
      const s2c = new stream.PassThrough()

      const sock = yield* stdioSocket({
        writable: stream.Writable.toWeb(c2s) as WritableStream<Uint8Array>,
        readable: stream.Readable.toWeb(s2c) as ReadableStream<Uint8Array>,
      })

      const fiber = yield* Effect.forkChild(Effect.flip(connectPipe(sock)))
      yield* TestClock.adjust("29 seconds")
      assert.isUndefined(fiber.pollUnsafe())
      yield* TestClock.adjust("2 seconds")
      const failed = yield* Fiber.join(fiber)

      assert.isFalse(Predicate.isTagged(failed, "PipeIncompatible"))
      assert.include(failed.message, "in time")
    }).pipe(Effect.scoped),
  )
})
