import { App } from "@vibest/core/app"
import { Bus } from "@vibest/core/bus"
import { Admission } from "@vibest/core/dispatch/admission"
import { Drain } from "@vibest/core/runtime/drain"
import { machinesListing, Runtimes } from "@vibest/core/runtime/registry"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden, WrongInstance } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { CAPABILITIES, GENERATION } from "@vibest/protocol/protocol"
import type { ServerIdentity } from "@vibest/protocol/schemas"
import { pageReply } from "@vibest/schema/page"
import { PROTOCOL } from "@vibest/schema/version"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Deferred, Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Kind } from "../machine/kind.ts"
import { Requests } from "../requests.ts"
import { stopOnce as stopServer } from "../stop.ts"
import { UpdateCheck } from "../update-check.ts"

export * as ServerHandlers from "./server.ts"

export class Identity extends Context.Service<Identity, ServerIdentity>()("vibest/ServerIdentity") {}

export const identityNode = LayerNode.unbound(Identity)

export class Shutdown extends Context.Service<Shutdown, Deferred.Deferred<void>>()("vibest/ServerShutdown") {}

export const shutdownNode = LayerNode.unbound(Shutdown)

export const ServerHandler = HttpApiBuilder.group(VibestApi, "server.server", (handlers) =>
  Effect.gen(function* () {
    const runtimes = yield* Runtimes.Service
    const concurrency = yield* Admission.Service
    const identity = yield* Identity
    const updateStatus = yield* UpdateCheck.Service
    const { version } = yield* App.Service
    const { kind: machineKind } = yield* Kind.HostKind
    const shutdown = yield* Shutdown
    const drain = yield* Drain.Service
    const bus = yield* Bus.Service
    const stopOnce = stopServer({ drain, bus, shutdown })

    return handlers
      .handle("server.ping", () =>
        machinesListing(runtimes, []).pipe(
          Effect.map((machines) =>
            machines.flatMap((machine) =>
              machine.runtimes.map((r) => ({
                kind: r.runtime,
                status: r.status,
                ...(r.reason !== undefined && { reason: r.reason }),
              })),
            ),
          ),
          Effect.zip(updateStatus),
          Effect.map(([rows, update]) => ({
            protocol: PROTOCOL,
            version,
            machineKind,
            runtimes: rows,
            update,
            ...identity,
            capabilities: CAPABILITIES,
            generation: GENERATION,
            remote: [...REMOTE_CALLS],
          })),
        ),
      )
      .handle("server.concurrency", () =>
        Effect.map(concurrency.rules, (rules) => ({ ...rules, max: rules.max ?? null })),
      )
      .handle("server.requests", () => Requests.list.pipe(Effect.map((data) => pageReply({ data }))))
      .handle("server.stop", ({ payload: { instance } }) =>
        Effect.gen(function* () {
          const c = yield* Caller

          if (!Predicate.isTagged(c, "Cli"))
            return yield* new Forbidden({
              method: "server.stop",
              message: "only the user stops vibestd (vibest server restart); an agent may not",
              actionBy: "user",
            })

          if (instance !== identity.instance)
            return yield* new WrongInstance({ expected: instance, actual: identity.instance ?? null })

          return yield* stopOnce(instance, "server.stop")
        }),
      )
  }),
)
