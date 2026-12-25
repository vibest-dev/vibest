import { HttpConnector } from "@vibest/client/client"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { Identity } from "@vibest/core/identity"
import { RemoteStore } from "@vibest/core/remote/store"
import { GENERATION } from "@vibest/protocol/protocol"
import { Environment, EnvironmentInviteFailed, GuestNotFound } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, Exit, Layer, Schema, Scope, Semaphore, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"

import { VibestApiTools } from "../codemode/vibest-api-tools.ts"
import { Devices } from "../devices.ts"
import { Iroh } from "./iroh.ts"
import { servePipe } from "./serve-pipe.ts"

export * as Guests from "./guests.ts"

export const INVITE_TTL = Duration.minutes(10)
const SECRET_BYTES = 32
const HANDSHAKE_WAIT = Duration.seconds(10)
const RELAY_WAIT = Duration.seconds(20)

const commandName = (name: string) => {
  const plain = name.replaceAll(/[^A-Za-z0-9._-]+/g, "-")

  return Schema.is(Environment.Name)(plain) ? plain : Environment.Name.make("peer")
}

const make = Effect.gen(function* () {
  const iroh = yield* Iroh.Service
  const remoteStore = yield* RemoteStore.Service
  const self = yield* Identity.Service
  const { version } = yield* App.Service
  const random = yield* SecureRandom.SecureRandom
  const http = (yield* HttpConnector.Service)((yield* Layout).socket)
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const invites = new Map<string, number>()
  const live = new Map<string, Set<Iroh.Connection>>()
  let accepting: Scope.Closeable | undefined

  const pipe = (connection: Iroh.Connection) =>
    Effect.gen(function* () {
      const { publicKey } = connection
      yield* Effect.acquireRelease(
        Effect.sync(() => live.set(publicKey, (live.get(publicKey) ?? new Set()).add(connection))),
        () =>
          Effect.sync(() => {
            const open = live.get(publicKey)
            open?.delete(connection)

            if (open?.size === 0) live.delete(publicKey)
          }),
      )
      const guest = (yield* remoteStore.guests).find((row) => row.publicKey === publicKey)

      if (guest === undefined) return yield* connection.refuse("not a guest")
      const socket = yield* connection.socket.pipe(Effect.timeout(HANDSHAKE_WAIT))
      yield* servePipe(socket, guest.environmentId, http).pipe(Effect.raceFirst(connection.closed))
    })

  const accept = (publicKey: string, input: typeof Iroh.RedeemInput.Type) =>
    lock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const secret = [...invites.keys()].find((known) => Devices.sameToken(known, input.secret))

        if (secret === undefined || invites.get(secret)! <= now) return undefined

        if (input.generation !== GENERATION) return { type: "mismatch" as const, version, generation: GENERATION }

        if (!(yield* remoteStore.addGuest({ environmentId: input.environmentId, publicKey, name: input.name })))
          return {
            type: "refused" as const,
            message:
              "it knows this environment by another key, or this key by another environment; remove the old one there (vibest environment ls, then vibest environment remove or vibest environment revoke), then use the code again",
          }
        invites.delete(secret)

        return { type: "accepted" as const }
      }),
    )

  const redeem = (connection: Iroh.Connection) =>
    Effect.gen(function* () {
      if (invites.size === 0) return yield* connection.refuse("no invite")

      const answered = yield* Effect.gen(function* () {
        const socket = yield* connection.socket
        const reader = yield* socket.reader
        const writer = yield* socket.writer
        const input = yield* Effect.flatMap(Iroh.readLine(reader), Schema.decodeUnknownEffect(Iroh.RedeemInput))
        const answer = yield* accept(connection.publicKey, input)

        if (answer === undefined) return false
        yield* writer.write(`${yield* Schema.encodeEffect(Iroh.Redeemed)(answer)}\n`)

        return true
      }).pipe(Effect.timeout(HANDSHAKE_WAIT))

      yield* answered
        ? connection.closed.pipe(Effect.timeout(HANDSHAKE_WAIT))
        : connection.refuse("the code is not valid")
    })

  const serve = (handshake: Iroh.Handshake) =>
    handshake.pipe(
      Effect.timeout(HANDSHAKE_WAIT),
      Effect.flatMap((connection) => (connection.protocol === "redeem" ? redeem(connection) : pipe(connection))),
      Effect.scoped,
      Effect.ignore,
      Effect.catchDefect((defect) => Effect.logError("serving another environment failed", defect)),
    )

  const sync = lock.withPermit(
    Effect.gen(function* () {
      const needed = invites.size > 0 || (yield* remoteStore.guests).length > 0

      if (needed === (accepting !== undefined)) return

      if (accepting !== undefined) {
        const held = accepting
        accepting = undefined

        return yield* Scope.close(held, Exit.void)
      }

      const held = yield* Scope.fork(scope)

      yield* iroh.endpoint.pipe(
        Effect.flatMap((endpoint) =>
          endpoint.incoming.pipe(
            Stream.mapEffect(serve, { concurrency: "unbounded" }),
            Stream.runDrain,
            Effect.forkScoped,
          ),
        ),
        Scope.provide(held),
        Effect.onError(() => Scope.close(held, Exit.void)),
      )
      accepting = held
    }),
  )

  const drop = (secret: string) => Effect.sync(() => invites.delete(secret)).pipe(Effect.andThen(sync), Effect.ignore)

  yield* sync.pipe(
    Effect.catch((error) => Effect.logWarning(`environments added by code cannot connect: ${error.message}`)),
    Effect.forkScoped,
  )

  return {
    list: Effect.map(remoteStore.guests, (rows) =>
      rows.map(({ environmentId, name, publicKey, createdAt }) => ({
        environmentId,
        name,
        connected: live.has(publicKey),
        createdAt,
      })),
    ),

    invite: Effect.fn("Guests.invite")(function* () {
      const secret = Hex.encode(yield* random.randomBytes(SECRET_BYTES))
      const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(INVITE_TTL)
      invites.set(secret, expiresAt)

      return yield* Effect.gen(function* () {
        yield* sync
        const endpoint = yield* iroh.endpoint

        const relay = yield* endpoint.relay.pipe(
          Effect.timeoutOrElse({
            duration: RELAY_WAIT,
            orElse: () => Effect.fail(new Iroh.IrohFailed({ message: "no relay server answered in 20 s" })),
          }),
        )

        yield* drop(secret).pipe(Effect.delay(INVITE_TTL), Effect.forkIn(scope))

        return {
          code: InviteCode.encode({ publicKey: endpoint.publicKey, environmentId: self.id, secret, relay }),
          name: commandName(self.name),
          expiresAt,
        }
      }).pipe(
        Effect.scoped,
        Effect.onError(() => drop(secret)),
        Effect.mapError((error) => new EnvironmentInviteFailed({ message: error.message })),
      )
    }),

    revoke: Effect.fn("Guests.revoke")(function* (environmentId: Environment.Id) {
      const guest = yield* remoteStore.removeGuest(environmentId)

      if (guest === undefined)
        return yield* GuestNotFound.of(
          environmentId,
          (yield* remoteStore.guests).map((row) => row.environmentId),
        )
      yield* Effect.forEach([...(live.get(guest.publicKey) ?? [])], (connection) => connection.refuse("revoked"), {
        discard: true,
      })
      yield* sync.pipe(Effect.ignore)

      return { environmentId, name: guest.name }
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Guests") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Iroh.node,
    RemoteStore.node,
    Identity.node,
    App.node,
    VibestApiTools.httpConnectorNode,
    PlatformNode.layout,
    PlatformNode.secureRandom,
  ],
})
