import { Context, Option } from "effect"
import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { type DefinedEndpoint, VibestApi } from "./api.ts"
import {
  AccessAnnotation,
  type AccessLevel,
  CodeModeAnnotation,
  type CodeModeOffer,
  type Here,
  HereAnnotation,
} from "./endpoint.ts"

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

const annotated = <A>(tag: Context.Key<unknown, A>): ReadonlyMap<string, A> =>
  new Map(
    endpoints.flatMap((endpoint) =>
      Option.toArray(Context.getOption(endpoint.annotations, tag)).map((value): [string, A] => [
        endpoint.identifier,
        value,
      ]),
    ),
  )

export const CODEMODE: ReadonlyMap<string, CodeModeOffer> = annotated(CodeModeAnnotation)

export const HERE: ReadonlyMap<string, Here> = annotated(HereAnnotation)

export const forwarded = (method: string) => !HERE.has(method)

export const REMOTE_CALLS: ReadonlySet<string> = new Set(
  Object.entries(ACCESS)
    .filter(([method, access]) => forwarded(method) || [access].flat().includes("remote"))
    .map(([method]) => method),
)

export const STABLE_CALLS: ReadonlySet<string> = new Set(["server.ping", "server.stop", "server.upgrade"])
