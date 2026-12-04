import type { MachineFailed, MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import type { Handback, SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Deferred, Effect, Layer } from "effect"

export * as RemotePort from "./remote-port.ts"

export type Unreached = MachineUnavailable | MachineIncompatible | UnknownMachine | MachineFailed

export interface SyncExtra {
  readonly handoff?:
    | {
        readonly harness?: string | undefined
        readonly provider?: string | undefined
        readonly model?: string | undefined
      }
    | undefined
  readonly start?: SessionStart | undefined
  readonly wait?: boolean | undefined
  readonly release?: boolean | undefined
  readonly acked?: ReadonlyArray<string> | undefined
  readonly retired?: boolean | undefined
  readonly archived?: boolean | undefined
}

export interface SyncAnswer {
  readonly refused?: string | undefined
  readonly archived?: boolean | undefined
  readonly handback?: Handback | undefined
  readonly kept?: string | undefined
  readonly choice?:
    | {
        readonly harness: string
        readonly provider?: string | undefined
        readonly model?: string | undefined
      }
    | undefined
}

export interface Remote {
  readonly push: (machine: string, id: string, extra?: SyncExtra) => Effect.Effect<SyncAnswer, Unreached>
  readonly pin: (directory: string) => Effect.Effect<SessionStart, Unreached>
}

export const make = Effect.gen(function* () {
  const bound = yield* Deferred.make<Remote>()

  return {
    bind: (remote: Remote) => Deferred.succeed(bound, remote),
    push: (machine: string, id: string, extra?: SyncExtra) =>
      Deferred.await(bound).pipe(Effect.flatMap((remote) => remote.push(machine, id, extra))),
    pin: (directory: string) => Deferred.await(bound).pipe(Effect.flatMap((remote) => remote.pin(directory))),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/RemotePort") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
