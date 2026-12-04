import type { Sender } from "@vibest/schema/event"
import type { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import type {
  AllocationFailed,
  HandoffRefused,
  HarnessId,
  HarnessUnavailable,
  LaunchFailed,
  NoHarnessChosen,
  NoRuntime,
  NoSuchSession,
  SessionBusy,
} from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Deferred, Effect, Layer } from "effect"

import type { PinnedFolder } from "../project/create.ts"
import type { HandoffText } from "../session/sql-carrier.ts"

export * as HandoffPort from "./handoff-port.ts"

export interface Placement {
  readonly root: string
  readonly commit?: string | undefined
  readonly folders?: ReadonlyArray<PinnedFolder> | undefined
}

export interface HandoffInput {
  readonly harness?: HarnessId | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly machine?: string | undefined
  readonly placement?: Placement | undefined
  readonly input?: HandoffText | undefined
}

export interface HandedOff {
  readonly id: string
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly runtime: string
  readonly message: string
}

export type HandoffError =
  | AllocationFailed
  | NoSuchSession
  | HandoffRefused
  | SessionBusy
  | SessionRefused
  | PluginsNotActive
  | HarnessUnavailable
  | NoHarnessChosen
  | NoRuntime
  | LaunchFailed

export type Handoff = (id: string, input: HandoffInput, by: Sender) => Effect.Effect<HandedOff, HandoffError>

export const make = Effect.gen(function* () {
  const bound = yield* Deferred.make<Handoff>()

  return {
    bind: (handoff: Handoff) => Deferred.succeed(bound, handoff),
    handoff: (id: string, input: HandoffInput, by: Sender) =>
      Deferred.await(bound).pipe(Effect.flatMap((handoff) => handoff(id, input, by))),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/HandoffPort") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
