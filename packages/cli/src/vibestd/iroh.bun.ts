import type { BiStream, Connection, Endpoint, Incoming } from "@number0/iroh"
import { stdioSocket } from "@vibest/client/pipe"
import { messageOf } from "@vibest/schema/error"
import { PhoneLink } from "@vibest/schema/phone-link"
import { Iroh } from "@vibest/server/environment/iroh"
import { Cause, Deferred, Effect, Stream } from "effect"

const REFUSED = 403n
const CHUNK = 64 * 1024
const CLOSE_WAIT = "2 seconds"
const FIRST_PORT = 20_000
const PORTS = 10_000
const TAILSCALE = /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

const bytes = (text: string) => new TextEncoder().encode(text)

const attempt = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (cause) => new Iroh.IrohFailed({ message: messageOf(cause).replaceAll(/\s+/g, " ").trim() }),
  })

const socketOf = ({ send, recv }: BiStream) =>
  stdioSocket({
    readable: new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const chunk = await recv.read(CHUNK)

        if (chunk.length === 0) controller.close()
        else controller.enqueue(chunk)
      },
    }),
    writable: new WritableStream<Uint8Array>({
      write: (chunk) => send.writeAll(chunk),
      close: () => send.finish(),
    }),
  })

type Native = Pick<Connection, "alpn" | "close" | "closed"> & { readonly remoteId: () => { toString(): string } }

export const handshake = <C extends Native>(
  open: () => Promise<C>,
  stream: (connection: C) => Promise<BiStream>,
): Iroh.Handshake =>
  Effect.acquireRelease(
    attempt(async (signal) => {
      const connection = await open()

      if (signal.aborted) connection.close(0n, bytes("abandoned"))

      return connection
    }),
    (connection) => Effect.sync(() => connection.close(0n, bytes("done"))),
    { interruptible: true },
  ).pipe(
    Effect.map((connection) => {
      const closed = Deferred.makeUnsafe<Effect.Success<Iroh.Connection["closed"]>>()

      void connection
        .closed()
        .then((message) =>
          Deferred.doneUnsafe(closed, Effect.succeed({ refused: message.includes(`(code ${REFUSED})`), message })),
        )

      return {
        publicKey: connection.remoteId().toString(),
        protocol: new TextDecoder().decode(connection.alpn()) === PhoneLink.ALPN.redeem ? "redeem" : "pipe",
        socket: Effect.flatMap(
          attempt(() => stream(connection)),
          socketOf,
        ),
        closed: Deferred.await(closed),
        refuse: (message) => Effect.sync(() => connection.close(REFUSED, bytes(message))),
      }
    }),
  )

const arrivals = (endpoint: Endpoint) => {
  let next: Promise<Incoming | null> | undefined

  const pull = attempt(() => (next ??= endpoint.acceptNext())).pipe(
    Effect.flatMap((incoming) => {
      next = undefined

      return incoming === null
        ? Cause.done()
        : Effect.succeed([
            handshake(
              async () => (await incoming.accept()).connect(),
              (connection) => connection.acceptBi(),
            ),
          ] as const)
    }),
  )

  return Stream.fromPull(Effect.succeed(pull)).pipe(Stream.catch(() => Stream.empty))
}

export const portOf = (publicKey: string) => FIRST_PORT + (Number.parseInt(publicKey.slice(0, 8), 16) % PORTS)

export const isTailscale = (address: string) => TAILSCALE.test(address)

export const bind: Iroh.Bind["Service"] = ({ secretKey, relays }) =>
  Effect.gen(function* () {
    const iroh = yield* attempt(() => import("@number0/iroh"))

    const listenOn = (port: number) =>
      attempt(async () => {
        const builder = iroh.Endpoint.builder()

        if (relays.length === 0) iroh.presetN0(builder)
        else {
          iroh.presetMinimal(builder)
          builder.relayMode(iroh.RelayMode.customFromUrls([...relays]))
        }

        builder.secretKey(secretKey)
        builder.alpns(Object.values(PhoneLink.ALPN).map(bytes))
        builder.bindAddr(`0.0.0.0:${port}`)

        return builder.bind()
      })

    const publicKey = iroh.SecretKey.fromBytes(secretKey).public().toString()

    const endpoint = yield* Effect.acquireRelease(
      listenOn(portOf(publicKey)).pipe(Effect.catch(() => listenOn(0))),
      (endpoint) => attempt(() => endpoint.close()).pipe(Effect.timeout(CLOSE_WAIT), Effect.ignore),
    )

    return {
      publicKey,
      relay: attempt(() => endpoint.online()).pipe(
        Effect.flatMap(() => {
          const relay = endpoint.addr().relayUrl()

          return relay === null
            ? Effect.fail(new Iroh.IrohFailed({ message: "no relay server answered" }))
            : Effect.succeed(relay)
        }),
      ),
      tailscale: Effect.sync(() => endpoint.addr().directAddresses().filter(isTailscale)),
      connect: ({ publicKey, relay }, protocol) =>
        handshake(
          () =>
            endpoint.connect(
              new iroh.EndpointAddr(iroh.EndpointId.fromString(publicKey), relay),
              bytes(PhoneLink.ALPN[protocol]),
            ),
          (connection) => connection.openBi(),
        ),
      incoming: arrivals(endpoint),
    }
  })
