import type { EnvironmentDown } from "@vibest/core/environment/link"
import type { Environment } from "@vibest/schema/environment"
import type { Effect } from "effect"
import type * as Socket from "effect/socket/Socket"

export interface Dialed {
  readonly socket: Socket.Socket
  readonly ended: Effect.Effect<EnvironmentDown>
  readonly upgrade: (environmentId: Environment.Id | undefined) => string
  readonly garbled: string
}
