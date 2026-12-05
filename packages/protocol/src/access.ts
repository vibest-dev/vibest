import { Context, Option } from "effect"
import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { type DefinedEndpoint, VibestApi } from "./api.ts"
import { type Access, AccessAnnotation, type AccessLevel, CodeModeAnnotation, type CodeModeOffer } from "./endpoint.ts"

type ApiGroups<A> = A extends HttpApi.HttpApi<infer _Id, infer G> ? G : never

export type EndpointId = HttpApiEndpoint.Identifier<HttpApiGroup.Endpoints<ApiGroups<VibestApi>>>

type AccessTable = { readonly [E in DefinedEndpoint as E["identifier"]]: E["~access"] }

const endpoints = Object.values(VibestApi.groups).flatMap((group) => Object.values(group.endpoints))

function accessTable(): AccessTable
function accessTable(): Readonly<Record<string, AccessLevel>> {
  return Object.fromEntries(
    endpoints.map((endpoint) => [endpoint.identifier, Context.get(endpoint.annotations, AccessAnnotation)]),
  )
}

export const ACCESS = accessTable() satisfies Record<EndpointId, AccessLevel>

export const CODEMODE: ReadonlyMap<string, CodeModeOffer> = new Map(
  endpoints.flatMap((endpoint) =>
    Option.toArray(Context.getOption(endpoint.annotations, CodeModeAnnotation)).map(
      (offer): [string, CodeModeOffer] => [endpoint.identifier, offer],
    ),
  ),
)

const kindsOf = (access: AccessLevel): ReadonlyArray<Access> => [access].flat()

const callsFor = (kind: Access): ReadonlyArray<string> =>
  Object.entries(ACCESS)
    .filter(([, access]) => kindsOf(access).includes(kind))
    .map(([method]) => method)

export const UI_CALLS: ReadonlySet<string> = new Set([
  ...callsFor("user"),
  "session.send",
  "session.link",
  "session.unlink",
  "session.interrupt",
  "session.stop",
  "session.archive",
  "session.peek",
  "session.get",
  "harness.list",
  "agent.list",
])

export const REMOTE_CALLS: ReadonlySet<string> = new Set(callsFor("remote"))

export const FORWARDED_CALLS: ReadonlySet<string> = new Set(
  [...REMOTE_CALLS].filter(
    (method) =>
      method !== "daemon.ping" &&
      method !== "harness.list" &&
      method !== "agent.list" &&
      method !== "machine.load" &&
      method !== "worktree.list" &&
      method !== "project.clone" &&
      method !== "project.open" &&
      method !== "session.launch" &&
      method !== "watch.subscribe" &&
      !method.startsWith("remote."),
  ),
)
