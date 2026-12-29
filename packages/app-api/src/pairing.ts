import { PIPE_BASE } from "@vibest/client/pipe"
import { GUEST_PATH } from "@vibest/protocol/groups/environment"
import { DeviceLink } from "@vibest/schema/device-link"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { Effect, Layer, ManagedRuntime, Predicate, Schedule } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"

import { type Problem, problemOf } from "./connection-problem.ts"
import { type Dial, lineLayer, type Renewed, redeemOver } from "./line.ts"

export interface Computer {
  readonly id: string
  readonly name: string
  readonly url: string
  readonly token: string
  readonly deviceId: string
  readonly peer?: DeviceLink.Peer | undefined
  readonly signedOut?: boolean | undefined
}

export interface Phone {
  readonly dial: (peer: DeviceLink.Peer, protocol: string) => Dial
  readonly renewed?: Renewed
  readonly networkBack?: (listener: () => void) => () => void
}

export type Invite = DeviceLink.Link | { readonly computer: Computer }

const ENTER = "/auth/enter"
const ANSWER_WAIT = "20 seconds"
const ASK_AGAIN = "2 seconds"

const parsed = (text: string): URL | null => {
  try {
    return new URL(text.trim())
  } catch {
    return null
  }
}

export const inviteOf = (text: string): Invite | null => {
  const given = DeviceLink.decode(text)

  if (given !== undefined) return given
  const link = parsed(text)

  if (link?.protocol !== "http:" || link.hostname !== "127.0.0.1" || link.pathname !== ENTER) return null
  const [id = "", token = ""] = (link.searchParams.get("token") ?? "").split(".")

  if (id === "" || token === "") return null

  return { computer: { id, name: link.host, url: `${link.protocol}//${link.host}`, token, deviceId: "" } }
}

export class SignInFailed extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message)
  }
}

const refusal = (type: Problem["type"], message: string) => new SignInFailed({ type, message })

export const httpTo = ({ peer, signedOut }: Computer, phone: Phone): Layer.Layer<HttpClient.HttpClient> =>
  peer === undefined
    ? FetchHttpClient.layer
    : lineLayer(phone.dial(peer, DeviceLink.ALPN.pipe), phone.renewed, signedOut)

export const signOut = async (computer: Computer, phone: Phone): Promise<boolean> => {
  const runtime = ManagedRuntime.make(httpTo(computer, phone))

  try {
    return await runtime.runPromise(
      HttpClient.execute(
        HttpClientRequest.delete(`${computer.url}${GUEST_PATH}/${computer.deviceId}`).pipe(
          HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
          HttpClientRequest.bearerToken(computer.token),
        ),
      ).pipe(
        Effect.retry({ times: 1, schedule: Schedule.spaced(ASK_AGAIN) }),
        Effect.map(({ status }) => status < 300 || status === 401 || status === 404),
        Effect.timeout(ANSWER_WAIT),
        Effect.orElseSucceed(() => false),
      ),
    )
  } finally {
    await runtime.dispose()
  }
}

const bare = ManagedRuntime.make(Layer.empty)

const THERE = { name: "The environment" }

export const signIn = async (link: string, phoneName: string, phone: Phone): Promise<Computer> => {
  const invite = inviteOf(link)

  if (invite === null)
    throw refusal("other", "This is not a code of Vibest. Run `vibest environment invite` and scan what it shows.")

  if ("computer" in invite) return invite.computer
  const { secret, publicKey, relays } = invite
  const peer = { publicKey, relays }

  return bare.runPromise(
    redeemOver(phone.dial(peer, DeviceLink.ALPN.redeem), { secret, name: phoneName.slice(0, 80) }).pipe(
      Effect.map(({ environmentId, name, deviceId }) => ({
        id: environmentId,
        name,
        url: PIPE_BASE,
        token: "",
        deviceId,
        peer,
      })),
      Effect.mapError((error) =>
        Predicate.isTagged(error, "LineRefused")
          ? refusal("code", "This code was used or is too old. Run `vibest environment invite` for a new one.")
          : new SignInFailed(problemOf(error, THERE)),
      ),
    ),
  )
}
