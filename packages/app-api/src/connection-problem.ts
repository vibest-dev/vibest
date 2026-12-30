import { Data, Predicate } from "effect"
import { HttpClientError } from "effect/http"

export interface Problem {
  readonly type: "signed_out" | "asleep" | "stopped" | "version" | "offline" | "code" | "other"
  readonly message: string
}

interface Place {
  readonly name: string
}

export type TooOld = "host" | "computer"

export const CHAT_SINCE = "0.0.9"

export const tooOldOf = (error: Error): TooOld | null => {
  if (Predicate.isTagged(error, "EndpointNotFound")) return "host"

  return Predicate.isTagged(error, "EnvironmentIncompatible") ? "computer" : null
}

export type Failure = Error | { readonly status: number }

const httpStatusOf = (error: Error): number | undefined => {
  if (HttpClientError.isHttpClientError(error)) return error.response?.status

  return error.cause instanceof Error ? httpStatusOf(error.cause) : undefined
}

const statusOf = (failure: Failure): number | undefined =>
  failure instanceof Error ? httpStatusOf(failure) : failure.status

export const isEndpointNotFound = (failure: Failure): boolean => {
  if (failure instanceof Error && Predicate.isTagged(failure, "EndpointNotFound")) return true

  return statusOf(failure) === 404
}

export class DeviceAddUnsupported extends Data.TaggedError("DeviceAddUnsupported")<{
  readonly computer: string
  readonly message: string
}> {
  static of(computer: string) {
    return new DeviceAddUnsupported({
      computer,
      message: `${computer} needs a newer Vibest. Scan its code instead.`,
    })
  }
}

export const isPushUnsupported = (failure: Failure): boolean => {
  if (failure instanceof Error) {
    if (Predicate.isTagged(failure, "EndpointNotFound")) return true

    if (Predicate.isTagged(failure, "DeviceNotFound")) return false
  }

  return statusOf(failure) === 404
}

const textOf = (failure: Failure): string => {
  if (!(failure instanceof Error)) return ""

  return failure.cause instanceof Error ? `${failure.message} ${textOf(failure.cause)}` : failure.message
}

export const problemOf = (failure: Failure, { name }: Place): Problem => {
  const status = statusOf(failure)
  const text = textOf(failure)

  if (status === 401)
    return {
      type: "signed_out",
      message: `This phone is signed out of ${name}. Scan a new code there.`,
    }

  if (status === 409)
    return { type: "version", message: `${name} runs another version of Vibest. Update this app, or Vibest there.` }

  if (status === 502 || status === 503) return { type: "stopped", message: `Vibest is not running on ${name}.` }

  if (/appears to be offline|network is unreachable/i.test(text))
    return { type: "offline", message: "This phone has no internet connection." }

  if (/timed? ?out|timeout|after \d+ms|no route to host|connection was lost/i.test(text))
    return { type: "asleep", message: `${name} does not answer. It may be asleep or off.` }

  if (/refused|(could not|failed to) connect to/i.test(text))
    return { type: "stopped", message: `Vibest is not running on ${name}, or this phone was removed there.` }

  return { type: "other", message: `${name} cannot be reached.` }
}
