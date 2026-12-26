import type { BiStream, Connection, Endpoint, Incoming } from "@number0/iroh"
import { stdioSocket } from "@vibest/client/pipe"
import { Device } from "@vibest/schema/device"
import { messageOf } from "@vibest/schema/error"
import { Iroh } from "@vibest/server/environment/iroh"
import { Cause, Deferred, Effect, Stream, Struct } from "effect"

const PROTOCOLS = {
  pipe: "vibest/pipe/1",
  redeem: "vibest/redeem/1",
  phone: Device.PROTOCOLS.phone,
  phoneSignIn: Device.PROTOCOLS.signIn,
} as const satisfies Record<Iroh.Protocol, string>

const protocolOf = (alpn: string) => Struct.keys(PROTOCOLS).find((protocol) => PROTOCOLS[protocol] === alpn) ?? "pipe"
const REFUSED = 403n
const CHUNK = 64 * 1024
const CLOSE_WAIT = "2 seconds"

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
        protocol: protocolOf(new TextDecoder().decode(connection.alpn())),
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

export const bind: Iroh.Bind["Service"] = ({ secretKey, relays }) =>
  Effect.gen(function* () {
    const iroh = yield* attempt(() => import("@number0/iroh"))

    const endpoint = yield* Effect.acquireRelease(
      attempt(async () => {
        const builder = iroh.Endpoint.builder()

        if (relays.length === 0) iroh.presetN0(builder)
        else {
          iroh.presetMinimal(builder)
          builder.relayMode(iroh.RelayMode.customFromUrls([...relays]))
        }

        builder.secretKey(secretKey)
        builder.alpns(Object.values(PROTOCOLS).map(bytes))

        return builder.bind()
      }),
      (endpoint) => attempt(() => endpoint.close()).pipe(Effect.timeout(CLOSE_WAIT), Effect.ignore),
    )

    return {
      publicKey: endpoint.id().toString(),
      relay: attempt(() => endpoint.online()).pipe(
        Effect.flatMap(() => {
          const relay = endpoint.addr().relayUrl()

          return relay === null
            ? Effect.fail(new Iroh.IrohFailed({ message: "no relay server answered" }))
            : Effect.succeed(relay)
        }),
      ),
      connect: ({ publicKey, relay }, protocol) =>
        handshake(
          () =>
            endpoint.connect(
              new iroh.EndpointAddr(iroh.EndpointId.fromString(publicKey), relay),
              bytes(PROTOCOLS[protocol]),
            ),
          (connection) => connection.openBi(),
        ),
      incoming: arrivals(endpoint),
    }
  })
