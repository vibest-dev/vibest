import { DEVICE_PATH, DEVICE_SIGN_IN_PATH } from "@vibest/protocol/groups/device"
import { Device } from "@vibest/schema/device"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { Schema } from "effect"

import { type Problem, problemOf } from "./connection-problem.ts"

export interface Computer {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly token: string
  readonly deviceId: string
}

export type Invite = { readonly url: string; readonly host: string } & (
  | { readonly code: string }
  | { readonly computer: Computer }
)

const ANSWER_MS = 20_000

const ENTER = "/auth/enter"

const parsed = (text: string): URL | null => {
  try {
    return new URL(text.trim())
  } catch {
    return null
  }
}

export const inviteOf = (text: string): Invite | null => {
  const link = parsed(text)

  if (link?.protocol === "vibest:") return inviteOf(link.searchParams.get("link") ?? "")

  if (link === null || link.pathname !== ENTER) return null
  const url = `${link.protocol}//${link.host}`
  const given = (name: string) => link.searchParams.get(name) ?? ""
  const code = given("code")

  if (link.protocol === "https:" && link.hostname.endsWith(".ts.net") && code !== "")
    return { url, host: link.host, code }

  const [id = "", token = ""] = given("token").split(".")

  if (link.protocol === "http:" && link.hostname === "127.0.0.1" && token !== "" && id !== "")
    return { url, host: link.host, computer: { id, name: link.host, url, token, deviceId: "" } }

  return null
}

export class SignInFailed extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message)
  }
}

const refusal = (type: Problem["type"], message: string) => new SignInFailed({ type, message })

const answer = async (fetch: typeof globalThis.fetch, url: string, init: RequestInit): Promise<Response> => {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), ANSWER_MS)

  try {
    return await fetch(url, { ...init, signal: abort.signal })
  } catch (error) {
    throw abort.signal.aborted ? new Error("timed out") : error
  } finally {
    clearTimeout(timer)
  }
}

export const signOut = (computer: Computer, fetch: typeof globalThis.fetch = globalThis.fetch): Promise<boolean> =>
  answer(fetch, `${computer.url}${DEVICE_PATH}/${computer.deviceId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${computer.token}`, [PROTOCOL_HEADER]: String(PROTOCOL) },
  }).then(
    ({ ok, status }) => ok || status === 401 || status === 404,
    () => false,
  )

const signedIn = Schema.decodeUnknownPromise(Device.SignedIn)

export const signIn = async (
  link: string,
  phoneName: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<Computer> => {
  const invite = inviteOf(link)

  if (invite === null)
    throw refusal(
      "other",
      "This is not a code of Vibest. Run `vibest device add` on the computer and scan what it shows.",
    )

  if ("computer" in invite) return invite.computer
  const place = { name: invite.host.split(".")[0]!, url: invite.url }

  try {
    const response = await answer(fetch, `${invite.url}${DEVICE_SIGN_IN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", [PROTOCOL_HEADER]: String(PROTOCOL) },
      body: JSON.stringify({ code: invite.code, name: phoneName.slice(0, 80) }),
    })

    if (response.status === 410)
      throw refusal("code", "This code was used or is too old. Run `vibest device add` on the computer for a new one.")

    if (!response.ok) throw new SignInFailed(problemOf({ status: response.status }, place))
    const { deviceId, token, environmentId, name } = await signedIn(await response.json())

    return { id: environmentId, name, url: invite.url, token, deviceId }
  } catch (error) {
    const problem =
      error instanceof SignInFailed
        ? error.problem
        : problemOf(error instanceof Error ? error : new Error(String(error)), place)

    throw problem.type === "stopped"
      ? refusal("stopped", `This code is too old, or Vibest is not running on ${place.name}. Make a new code there.`)
      : new SignInFailed(problem)
  }
}
