import type { ActionBy } from "@vibest/schema/guided-error"
import type { Older } from "@vibest/state/folder-chooser"
import type { Failure } from "@vibest/state/watch-state"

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
    readonly status?: number,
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
    status,
  )

export const unknownTo = (error: Error): Older | null => {
  if (!(error instanceof VibestdError)) return null

  if (error.tag === "EndpointNotFound") return "here"

  if (error.tag === "EnvironmentIncompatible") return "there"

  return null
}

interface CauseNode {
  readonly error?: CauseValue
  readonly defect?: CauseValue
  readonly message?: string
}

type CauseValue = string | CauseValue[] | CauseNode | null | undefined

const isText = (value: CauseValue): value is string => value !== null && value !== undefined && Object(value) !== value

const fromCauseValue = (value: CauseValue): string | null => {
  if (value === null || value === undefined) return null

  if (isText(value)) return value.trim() === "" ? null : value

  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = fromCauseValue(item)

      if (hit !== null) return hit
    }

    return null
  }

  return fromCauseValue(value.error) ?? fromCauseValue(value.defect) ?? fromCauseValue(value.message)
}

export const streamFailureMessage = (raw: string): string => {
  try {
    const parsed: CauseValue = JSON.parse(raw)
    const found = fromCauseValue(parsed)

    if (found !== null) return found
  } catch {}

  return raw.trim()
}
