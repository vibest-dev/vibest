export const PROTOCOL_HEADER = "vibest-protocol"
export const GENERATION_HEADER = "vibest-generation"
export const SESSION_HEADER = "vibest-session-id"
export const PROJECT_HEADER = "vibest-project-id"
export const HARNESS_HEADER = "vibest-harness"
export const APP_HEADER = "vibest-app"
export const DIRECTORY_HEADER = "vibest-directory"
export const ENVIRONMENT_ID_HEADER = "vibest-environment-id"
export const AUTHORIZATION_HEADER = "authorization"
export const USER_AGENT_HEADER = "user-agent"
export const VIA_HEADER = "via"
export const PREFER_HEADER = "prefer"
export const MINIMAL_ANSWER = "return=minimal"

export type Grammar = "integer" | "token" | "item" | "path" | "uuid" | "bearer" | "products" | "via" | "preference"

export type Header = {
  readonly name: string
  readonly grammar: Grammar
  readonly forwarded: boolean
  readonly tcp: boolean
  readonly description: string
}

export const HEADERS: ReadonlyArray<Header> = [
  {
    name: PROTOCOL_HEADER,
    grammar: "integer",
    forwarded: false,
    tcp: true,
    description:
      "The PROTOCOL of the caller's vibest install; another is refused with ProtocolRejected. An environment sends vibest-generation and via instead",
  },
  {
    name: GENERATION_HEADER,
    grammar: "integer",
    forwarded: false,
    tcp: false,
    description:
      "The GENERATION of the calling environment's vibestd, sent with via; another is refused with ProtocolRejected",
  },
  {
    name: SESSION_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The calling session's id (optional parameter process); without it the caller is the user",
  },
  {
    name: PROJECT_HEADER,
    grammar: "token",
    forwarded: true,
    tcp: true,
    description: "The project the call is about",
  },
  {
    name: HARNESS_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The calling harness (optional parameter session: its harness session)",
  },
  {
    name: APP_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The app the user acts through (optional parameter session)",
  },
  {
    name: DIRECTORY_HEADER,
    grammar: "path",
    forwarded: true,
    tcp: false,
    description:
      "The caller's folder, an absolute path as raw UTF-8 bytes, not percent-encoded; a user's call without vibest-project-id is about the project registered for it",
  },
  {
    name: ENVIRONMENT_ID_HEADER,
    grammar: "uuid",
    forwarded: false,
    tcp: true,
    description: "The UUID of the destination environment; omit for a local call",
  },
  {
    name: AUTHORIZATION_HEADER,
    grammar: "bearer",
    forwarded: false,
    tcp: true,
    description:
      "Bearer token, required on the TCP listener and not used on the Unix socket: the one vibestd wrote at its start, on 127.0.0.1 only, or the token of a signed-in phone, through Tailscale only",
  },
  {
    name: USER_AGENT_HEADER,
    grammar: "products",
    forwarded: true,
    tcp: true,
    description: "vibest-<harness>/<version> from a harness integration",
  },
  {
    name: VIA_HEADER,
    grammar: "via",
    forwarded: false,
    tcp: false,
    description: "1.1 <environmentId>: the environment a call between environments comes from",
  },
  {
    name: PREFER_HEADER,
    grammar: "preference",
    forwarded: false,
    tcp: true,
    description: `${MINIMAL_ANSWER} (RFC 7240), optional: a buffered JSON 200 over 20 KiB may be the Spilled schema instead of the success schema; otherwise the success schema comes back whole. Event streams and errors are unchanged`,
  },
]

export type Bare = string | number | boolean

export type Item = {
  readonly value: Bare
  readonly token: boolean
  readonly params: Readonly<Record<string, Bare>>
}

const TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*/
const KEY = /^[a-z*][a-z0-9_\-.*]*/
const INTEGER = /^-?[0-9]{1,15}(?![0-9.])/

type Read = { readonly value: Bare; readonly token: boolean; readonly rest: string }

const quoted = (input: string): Read | undefined => {
  let out = ""

  for (let i = 1; i < input.length; i++) {
    const char = input[i]!

    if (char === "\\") {
      const next = input[i + 1]

      if (next !== "\\" && next !== '"') return undefined
      out += next
      i++
    } else if (char === '"') {
      return { value: out, token: false, rest: input.slice(i + 1) }
    } else {
      const code = char.charCodeAt(0)

      if (code < 0x20 || code > 0x7e) return undefined
      out += char
    }
  }

  return undefined
}

const bare = (input: string): Read | undefined => {
  if (input.startsWith('"')) return quoted(input)

  if (input.startsWith("?1") || input.startsWith("?0"))
    return { value: input[1] === "1", token: false, rest: input.slice(2) }
  const integer = INTEGER.exec(input)

  if (integer !== null) return { value: Number(integer[0]), token: false, rest: input.slice(integer[0].length) }
  const token = TOKEN.exec(input)

  return token === null ? undefined : { value: token[0], token: true, rest: input.slice(token[0].length) }
}

export const parseItem = (input: string): Item | undefined => {
  const first = bare(input.trim())

  if (first === undefined) return undefined
  const params: Record<string, Bare> = {}
  let rest = first.rest

  while (rest.startsWith(";")) {
    rest = rest.slice(1).trimStart()
    const key = KEY.exec(rest)

    if (key === null) return undefined
    rest = rest.slice(key[0].length)

    if (rest.startsWith("=")) {
      const value = bare(rest.slice(1))

      if (value === undefined) return undefined
      params[key[0]] = value.value
      rest = value.rest
    } else {
      params[key[0]] = true
    }
  }

  return rest.trim() === "" ? { value: first.value, token: first.token, params } : undefined
}

const sfString = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`

export const tokenOf = (input: string) => {
  const item = parseItem(input)

  return item !== undefined && item.token && Object.keys(item.params).length === 0 ? String(item.value) : undefined
}

export const sessionHeaderValue = (sessionId: string, process?: string) =>
  process !== undefined && /^[0-9]+$/.test(process) ? `${sessionId};process=${Number(process)}` : sessionId

export const harnessHeaderValue = (harness: string, session?: string) =>
  session === undefined || session === "" ? harness : `${harness};session=${sfString(session)}`

export const userAgentOf = (harness: string | undefined, pluginVersion: string | undefined) =>
  harness !== undefined && pluginVersion !== undefined ? `vibest-${harness}/${pluginVersion}` : undefined

export const integrationVersion = (userAgent: string | undefined) => {
  for (const word of (userAgent ?? "").split(/\s+/)) {
    const found = /^vibest-[a-z0-9]+\/(\S+)$/.exec(word)

    if (found !== null) return found[1]
  }

  return undefined
}

export const viaOf = (environmentId: string) => `1.1 ${environmentId}`

export const viaOrigin = (via: string | undefined) => {
  const first = via?.split(",")[0]?.trim().split(/\s+/)

  return first === undefined || first.length < 2 ? undefined : first[1]
}

export const bearer = (token: string) => `Bearer ${token}`

export const bearerToken = (authorization: string | undefined) => {
  const found = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")

  return found === null ? undefined : found[1]
}
