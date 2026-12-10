import type { Actor } from "@vibest/schema/event"
import type { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import type {
  ExecutionAllocationFailed,
  HandoffRefused,
  HarnessId,
  HarnessUnavailable,
  SessionLaunchFailed,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  SessionBusy,
} from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Deferred, Effect, Layer } from "effect"

export * as HandoffPort from "./handoff-port.ts"

export interface HandoffInput {
  readonly harness?: HarnessId | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly machine?: string | undefined
}

export interface HandedOff {
  readonly sessionId: string
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly runtime: string
  readonly message: string
}

export type HandoffError =
  | ExecutionAllocationFailed
  | SessionNotFound
  | HandoffRefused
  | SessionBusy
  | SessionRefused
  | PluginsNotActive
  | HarnessUnavailable
  | NoHarnessChosen
  | NoRuntime
  | SessionLaunchFailed

export type Handoff = (id: string, input: HandoffInput, actor: Actor) => Effect.Effect<HandedOff, HandoffError>

export const make = Effect.gen(function* () {
  const bound = yield* Deferred.make<Handoff>()

  return {
    bind: (handoff: Handoff) => Deferred.succeed(bound, handoff),
    handoff: (id: string, input: HandoffInput, actor: Actor) =>
      Deferred.await(bound).pipe(Effect.flatMap((handoff) => handoff(id, input, actor))),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/HandoffPort") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
