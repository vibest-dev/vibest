export interface RefusalReason {
  readonly type?: string
  readonly sessionIds?: readonly string[]
  readonly sessionId?: string
}

export interface RefusalBody {
  readonly _tag?: string
  readonly message?: string
  readonly reason?: RefusalReason
}

export class VibestdError extends Error {
  constructor(
    readonly tag: string,
    message: string,
    readonly reason?: RefusalReason,
  ) {
    super(message)
  }
}

export const refusalFrom = (status: number, body: RefusalBody | null): VibestdError =>
  new VibestdError(body?._tag ?? "", body?.message ?? `vibestd answered ${status}`, body?.reason)
