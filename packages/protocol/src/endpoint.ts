import { Context, Predicate } from "effect"
import type { NonEmptyReadonlyArray } from "effect/Array"
import { HttpApi, type HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import type { Cli } from "./cli.ts"
import { CallerMiddleware, ProtocolMiddleware } from "./middleware.ts"

export type Access = "open" | "session" | "agent" | "owner" | "user" | "cli" | "self" | "remote"

export type AccessLevel = Access | readonly Access[]

export type CodeModeOffer = "offered" | "default"

export type Here = "process" | "link"

export class AccessAnnotation extends Context.Service<AccessAnnotation, AccessLevel>()("@vibest/protocol/Access") {}

export class CodeModeAnnotation extends Context.Service<CodeModeAnnotation, CodeModeOffer>()(
  "@vibest/protocol/CodeMode",
) {}

export class HereAnnotation extends Context.Service<HereAnnotation, Here>()("@vibest/protocol/Here") {}

export interface Accessed<A extends AccessLevel> {
  readonly "~access": A
}

interface Annotatable<E> {
  readonly identifier: string
  readonly annotateMerge: (annotations: Context.Context<never>) => E
}

interface Details {
  readonly description?: string
  readonly codemode?: CodeModeOffer
  readonly cli?: Cli
  readonly here?: Here
  readonly raw?: false
}

export function described<const A extends AccessLevel>(
  summary: string,
  access: A,
  details?: Details,
): <E extends Annotatable<E>>(endpoint: E) => E & Accessed<A>
export function described(summary: string, access: AccessLevel, details: Details = {}) {
  return <E extends Annotatable<E>>(endpoint: E): E =>
    endpoint.annotateMerge(
      Context.merge(
        OpenApi.annotations({
          identifier: endpoint.identifier,
          summary,
          description: details.description,
          override: {
            "x-vibest-access": access,
            ...(details.raw === false && { "x-vibest-raw": false }),
            ...(details.cli && { "x-cli": details.cli }),
          },
        }),
        Context.make(AccessAnnotation, access).pipe(
          (annotations) =>
            details.codemode === undefined
              ? annotations
              : Context.add(annotations, CodeModeAnnotation, details.codemode),
          (annotations) =>
            details.here === undefined ? annotations : Context.add(annotations, HereAnnotation, details.here),
        ),
      ),
    )
}

type GroupEndpoints = NonEmptyReadonlyArray<HttpApiEndpoint.Constraint>

type GroupSpec = string | { readonly description: string; readonly strictPayload?: boolean }

export interface Defined<E> {
  readonly "~defined": E
}

export type DefinedEndpoints<G> = G extends Defined<infer E> ? E : never

const baseGroup = <const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  spec: GroupSpec,
  endpoints: A,
) => {
  const description = Predicate.isString(spec) ? spec : spec.description
  const made = HttpApiGroup.make(`server.${name}`).add(...endpoints)

  return (
    !Predicate.isString(spec) && spec.strictPayload
      ? made.annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
      : made
  ).annotateMerge(OpenApi.annotations({ title: name, description }))
}

function defined<E>(): <G>(group: G) => G & Defined<E>
function defined() {
  return <G>(group: G): G => group
}

export const group = <const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  description: string,
  ...endpoints: A
) => baseGroup(name, description, endpoints).pipe(defined<A[number]>())

export const protocolGroup = <const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  description: string,
  ...endpoints: A
) => baseGroup(name, description, endpoints).middleware(ProtocolMiddleware).pipe(defined<A[number]>())

export const callerGroup = <const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  spec: GroupSpec,
  ...endpoints: A
) =>
  baseGroup(name, spec, endpoints)
    .middleware(CallerMiddleware)
    .middleware(ProtocolMiddleware)
    .pipe(defined<A[number]>())
