import { stdioSocket } from "@vibest/client/pipe"
import { Iroh } from "@vibest/server/environment/iroh"
import { Deferred, Effect, Queue, Stream } from "effect"
import { Hex } from "effect/encoding"

export const RELAY = "https://relay.example/"
export const TAILSCALE = "100.64.0.7:20007"
const BUFFERED = 1024

const announced = (relay: string) => {
  const url = new URL(relay)

  if (!url.pathname.endsWith("/")) url.pathname += "/"

  return url.href
}

const channel = () => {
  let controller: TransformStreamDefaultController<Uint8Array>

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(
    {
      start: (started) => {
        controller = started
      },
    },
    undefined,
    { highWaterMark: BUFFERED },
  )

  return { readable, writable, cut: () => controller.error(new Error("connection closed")) }
}

export class IrohNet {
  readonly bound: Array<ReadonlyArray<string>> = []
  readonly dialed: Array<string> = []
  private readonly listening = new Map<string, Queue.Queue<Iroh.Handshake>>()

  readonly bind: Iroh.Bind["Service"] = ({ secretKey, relays }) =>
    Effect.gen({ self: this }, function* () {
      const publicKey = Hex.encode(secretKey)
      const arrivals = yield* Queue.unbounded<Iroh.Handshake>()
      this.bound.push(relays)

      yield* Effect.acquireRelease(
        Effect.sync(() => this.listening.set(publicKey, arrivals)),
        () => Effect.sync(() => this.listening.delete(publicKey)),
      )

      return {
        publicKey,
        relay: Effect.succeed(announced(relays[0] ?? RELAY)),
        tailscale: Effect.succeed([TAILSCALE]),
        incoming: Stream.fromQueue(arrivals),
        connect: (peer, protocol) =>
          Effect.gen({ self: this }, function* () {
            this.dialed.push(peer.relay)
            const there = this.listening.get(peer.publicKey)

            if (there === undefined) return yield* new Iroh.IrohFailed({ message: "nobody answers" })
            const [up, down] = [channel(), channel()]
            const closed = yield* Deferred.make<{ readonly refused: boolean; readonly message: string }>()

            const close = (refused: boolean, message: string) =>
              Effect.map(Deferred.succeed(closed, { refused, message }), (first) => {
                if (first) [up, down].forEach(({ cut }) => cut())
              })

            const side = (remote: string, readable: typeof up, writable: typeof up): Iroh.Handshake =>
              Effect.acquireRelease(
                Effect.succeed({
                  publicKey: remote,
                  protocol,
                  socket: stdioSocket({ readable: readable.readable, writable: writable.writable }),
                  closed: Deferred.await(closed),
                  refuse: (message: string) => close(true, message),
                }),
                () => close(false, "done"),
              )

            yield* Queue.offer(there, side(publicKey, up, down))

            return yield* side(peer.publicKey, down, up)
          }),
      }
    })
}
