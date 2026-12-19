import type { ActionBy } from "@vibest/schema/guided-error"
import type { Failure } from "@vibest/view-model/watch-state"

export interface RefusalReason {
  readonly type?: string
  readonly sessionIds?: readonly string[]
  readonly sessionId?: string
}

export interface RefusalBody extends Failure {
  readonly reason?: RefusalReason
}

export class VibestdError extends Error {
  constructor(
    readonly tag: string,
    message: string,
    readonly reason?: RefusalReason,
    readonly action?: string,
    readonly actionBy?: ActionBy,
  ) {
    super(message)
  }
}

export const refusalFrom = (status: number, body: RefusalBody | null): VibestdError =>
  new VibestdError(
    body?._tag ?? "",
    body?.message ?? `vibestd answered ${status}`,
    body?.reason,
    body?.action,
    body?.actionBy,
  )
