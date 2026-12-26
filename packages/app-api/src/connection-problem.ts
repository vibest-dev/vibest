import { Predicate } from "effect"
import { HttpClientError } from "effect/http"

export interface Problem {
  readonly type: "signed_out" | "asleep" | "no_tailscale" | "stopped" | "version" | "offline" | "code" | "other"
  readonly message: string
}

interface Place {
  readonly name: string
  readonly url: string
}

export type TooOld = "host" | "computer"

export const tooOldOf = (error: Error): TooOld | null => {
  if (Predicate.isTagged(error, "EndpointNotFound")) return "host"

  return Predicate.isTagged(error, "EnvironmentIncompatible") ? "computer" : null
}

export type Failure = Error | { readonly status: number }

const statusOf = (failure: Failure): number | undefined => {
  if (!(failure instanceof Error)) return failure.status

  return HttpClientError.isHttpClientError(failure) ? failure.response?.status : undefined
}

const textOf = (failure: Failure): string => {
  if (!(failure instanceof Error)) return ""

  return failure.cause instanceof Error ? `${failure.message} ${textOf(failure.cause)}` : failure.message
}

export const problemOf = (failure: Failure, { name, url }: Place): Problem => {
  const status = statusOf(failure)
  const text = textOf(failure)

  if (status === 401)
    return {
      type: "signed_out",
      message: `This phone is signed out of ${name}. Run \`vibest device add\` there and scan the code.`,
    }

  if (status === 409)
    return { type: "version", message: `${name} runs another version of Vibest. Update this app or the computer.` }

  if (status === 502 || status === 503) return { type: "stopped", message: `Vibest is not running on ${name}.` }

  if (/appears to be offline|network is unreachable/i.test(text))
    return { type: "offline", message: "This phone has no internet connection." }

  if (/hostname could not be found|unable to resolve host|ENOTFOUND|EAI_AGAIN/i.test(text) && url.endsWith(".ts.net"))
    return { type: "no_tailscale", message: "This phone is not in Tailscale. Open the Tailscale app and connect." }

  if (/timed? ?out|timeout|after \d+ms|no route to host|connection was lost/i.test(text))
    return { type: "asleep", message: `${name} does not answer. It may be asleep or off.` }

  if (/refused|(could not|failed to) connect to/i.test(text))
    return { type: "stopped", message: `Vibest is not running on ${name}, or this phone was removed there.` }

  return { type: "other", message: `${name} cannot be reached.` }
}
