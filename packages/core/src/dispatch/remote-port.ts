import type { AgentFrom } from "@vibest/schema/event"
import type { MachineFailed, MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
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
  readonly archived?: boolean | undefined
}

export interface SyncAnswer {
  readonly refused?: string | undefined
  readonly archived?: boolean | undefined
  readonly message?: string | undefined
  readonly choice?:
    | {
        readonly harness: string
        readonly provider?: string | undefined
        readonly model?: string | undefined
      }
    | undefined
}

export interface Relayed {
  readonly id: string
  readonly remote: string
  readonly session: string
  readonly content: string
  readonly from: AgentFrom
}

export interface Remote {
  readonly push: (machine: string, id: string, extra?: SyncExtra) => Effect.Effect<SyncAnswer, Unreached>
  readonly relay: (item: Relayed) => Effect.Effect<boolean>
}

export const make = Effect.gen(function* () {
  const bound = yield* Deferred.make<Remote>()

  return {
    bind: (remote: Remote) => Deferred.succeed(bound, remote),
    push: (machine: string, id: string, extra?: SyncExtra) =>
      Deferred.await(bound).pipe(Effect.flatMap((remote) => remote.push(machine, id, extra))),
    relay: (item: Relayed) => Deferred.await(bound).pipe(Effect.flatMap((remote) => remote.relay(item))),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/RemotePort") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
