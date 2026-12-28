import { Config } from "@vibest/core/config"
import { PlatformNode } from "@vibest/core/effect/platform"
import { PrivateFile } from "@vibest/core/effect/private-file"
import { SealedFile } from "@vibest/core/effect/sealed-file"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { EnvironmentDown } from "@vibest/core/environment/link"
import { GENERATION } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Predicate,
  RcRef,
  Result,
  Schema,
  type Scope,
  type Stream,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"
import { Url } from "effect/http"
import type * as Socket from "effect/socket/Socket"

import type { Dialed } from "./dialed.ts"

export * as Iroh from "./iroh.ts"

const KEY_BYTES = 32
const IDLE = Duration.minutes(1)
const ANSWER_WAIT = Duration.seconds(20)
const LINE_MAX = 4096

export class IrohFailed extends Data.TaggedError("IrohFailed")<{ readonly message: string }> {}

export type Protocol = "pipe" | "redeem"

export interface Peer {
  readonly publicKey: string
  readonly relay: string
}

export interface Connection {
  readonly publicKey: string
  readonly protocol: Protocol
  readonly socket: Effect.Effect<Socket.Socket, IrohFailed>
  readonly closed: Effect.Effect<{ readonly refused: boolean; readonly message: string }>
  readonly refuse: (message: string) => Effect.Effect<void>
}

export type Handshake = Effect.Effect<Connection, IrohFailed, Scope.Scope>

export interface Endpoint {
  readonly publicKey: string
  readonly relay: Effect.Effect<string, IrohFailed>
  readonly tailscale: Effect.Effect<ReadonlyArray<string>>
  readonly connect: (peer: Peer, protocol: Protocol) => Handshake
  readonly incoming: Stream.Stream<Handshake>
}

export class Bind extends Context.Service<
  Bind,
  (options: {
    readonly secretKey: Uint8Array
    readonly relays: ReadonlyArray<string>
  }) => Effect.Effect<Endpoint, IrohFailed, Scope.Scope>
>()("@vibest/server/Iroh/Bind") {}

export const bindNode = LayerNode.unbound(Bind)

export interface Interface {
  readonly relays: Effect.Effect<ReadonlyArray<string>>
  readonly endpoint: Effect.Effect<Endpoint, IrohFailed, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Iroh") {}

const failed = (error: { readonly message: string }) => new IrohFailed({ message: error.message })

const canonical = (url: string) =>
  Url.fromString(url).pipe(
    Result.map(
      ({ hostname, port, pathname }) => `${hostname.replace(/\.$/, "")}:${port}${pathname.replace(/\/?$/, "/")}`,
    ),
    Result.getOrElse(() => url),
  )

const make = Effect.gen(function* () {
  const bind = yield* Bind
  const config = yield* Config.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const random = yield* SecureRandom.SecureRandom

  const generate = Effect.gen(function* () {
    const bytes = yield* random.randomBytes(KEY_BYTES)
    yield* PrivateFile.writePrivateAtomic(fs, path, layout.irohKey, Base64.encode(bytes))

    return bytes
  })

  const secretKey = fs.readFileString(layout.irohKey).pipe(
    Effect.flatMap((text) => SealedFile.decodeKey(text.trim(), `${layout.irohKey} is corrupted`)),
    Effect.catchReason("PlatformError", "NotFound", () => generate),
    Effect.mapError(failed),
  )

  const shared = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const { relays, unreadable } = yield* config.current

      if (relays === undefined || unreadable !== undefined)
        return yield* new IrohFailed({ message: `the relays in ${layout.config} cannot be read` })

      const endpoint = yield* bind({ secretKey: yield* secretKey, relays })

      if (relays.length === 0) return endpoint

      return {
        ...endpoint,
        connect: (peer, protocol) =>
          relays.some((relay) => canonical(relay) === canonical(peer.relay))
            ? endpoint.connect(peer, protocol)
            : Effect.fail(
                new IrohFailed({
                  message: `its relay ${peer.relay} is not in "relays" in ${layout.config}; add it there and run vibest server restart, or set the same relays on both machines and pair again`,
                }),
              ),
      } satisfies Endpoint
    }),
    idleTimeToLive: IDLE,
  })

  return Service.of({
    relays: Effect.map(config.current, ({ relays = [] }) => relays),
    endpoint: RcRef.get(shared),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    bindNode,
    Config.node,
    PlatformNode.layout,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.secureRandom,
  ],
})

export const RedeemInput = Schema.fromJsonString(
  Schema.Struct({
    secret: Schema.String,
    environmentId: Environment.Id,
    name: Schema.String,
    generation: Schema.Number,
  }),
)

export const Redeemed = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal("accepted") }),
    Schema.Struct({ type: Schema.Literal("refused"), message: Schema.String }),
    Schema.Struct({ type: Schema.Literal("mismatch"), version: Schema.String, generation: Schema.Number }),
  ]),
)

export const readLine = (reader: Socket.Reader) =>
  Effect.gen(function* () {
    const decoder = new TextDecoder()
    let text = ""

    while (!text.includes("\n")) {
      if (text.length > LINE_MAX) return yield* new IrohFailed({ message: "the answer is too long" })

      for (const chunk of yield* reader.pull) text += Predicate.isString(chunk) ? chunk : decoder.decode(chunk)
    }

    return text.slice(0, text.indexOf("\n"))
  })

const down = (error: { readonly message: string }) => new EnvironmentDown({ message: error.message })

const reach = (iroh: Interface, name: Environment.Name, peer: Peer, protocol: Protocol) =>
  Effect.gen(function* () {
    const endpoint = yield* iroh.endpoint
    const connection = yield* endpoint.connect(peer, protocol)

    return { connection, socket: yield* connection.socket }
  }).pipe(
    Effect.timeoutOrElse({
      duration: ANSWER_WAIT,
      orElse: () =>
        Effect.fail(
          new IrohFailed({
            message: `${name} did not answer in ${Duration.toSeconds(ANSWER_WAIT)} s; check that vibest runs there and that both machines are online`,
          }),
        ),
    }),
    Effect.mapError(down),
  )

export const redeem = Effect.fn("Iroh.redeem")(function* (
  iroh: Interface,
  name: Environment.Name,
  invite: InviteCode.Invite,
  self: { readonly id: Environment.Id; readonly name: string },
) {
  const { connection, socket } = yield* reach(iroh, name, invite, "redeem")

  const answer = yield* Effect.gen(function* () {
    const reader = yield* socket.reader
    const writer = yield* socket.writer

    const input = yield* Schema.encodeEffect(RedeemInput)({
      secret: invite.secret,
      environmentId: self.id,
      name: self.name,
      generation: GENERATION,
    })

    yield* writer.write(`${input}\n`)

    return yield* Effect.flatMap(readLine(reader), Schema.decodeUnknownEffect(Redeemed))
  }).pipe(
    Effect.timeoutOrElse({
      duration: ANSWER_WAIT,
      orElse: () => Effect.fail(new IrohFailed({ message: `${name} did not answer the invite code` })),
    }),
    Effect.catch((error) =>
      Effect.raceFirst(
        connection.closed,
        Effect.succeed({ refused: false, message: error.message }).pipe(Effect.delay("1 second")),
      ).pipe(
        Effect.map(({ refused, message }) => ({
          type: "refused" as const,
          message: `${refused ? "it is used, expired or wrong" : message}; make a new one there with vibest environment invite`,
        })),
      ),
    ),
  )

  if (answer.type === "refused")
    return yield* new EnvironmentDown({
      message: `${name} did not accept the code: ${answer.message}`,
    })

  if (answer.type === "mismatch")
    return yield* new EnvironmentDown({
      message: `${name} runs vibest ${answer.version} (generation ${answer.generation}, this environment ${GENERATION}); install one release on both machines (vibest upgrade), then use the code again`,
      stop: "mismatch",
    })

  return InviteCode.address(invite)
}, Effect.scoped)

export const dial = (
  iroh: Interface,
  name: Environment.Name,
  peer: Peer,
): Effect.Effect<Dialed, EnvironmentDown, Scope.Scope> =>
  Effect.map(reach(iroh, name, peer, "pipe"), ({ connection, socket }) => ({
    socket,
    ended: Effect.map(
      connection.closed,
      ({ refused, message }) =>
        new EnvironmentDown({
          message: refused
            ? `${name} no longer accepts this environment; remove it here, then add it again with a new code from vibest environment invite on ${name}`
            : `the connection to ${name} closed: ${message}`,
          ...(refused && { stop: "refused" as const }),
        }),
    ),
    upgrade: (savedAs) =>
      savedAs === undefined ? `run vibest upgrade on ${name}` : `run vibest environment upgrade ${savedAs}`,
    garbled: "install one release on both machines (vibest upgrade)",
  }))
