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

const baseGroup = (name: string, spec: GroupSpec, endpoints: GroupEndpoints) => {
  const description = Predicate.isString(spec) ? spec : spec.description
  const made = HttpApiGroup.make(`server.${name}`).add(...endpoints)

  return (
    !Predicate.isString(spec) && spec.strictPayload
      ? made.annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
      : made
  ).annotateMerge(OpenApi.annotations({ title: name, description }))
}

export function group<const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  description: string,
  ...endpoints: A
): HttpApiGroup.HttpApiGroup<`server.${Name}`, A[number], false> & Defined<A[number]>
export function group(name: string, description: string, ...endpoints: GroupEndpoints): HttpApiGroup.Constraint {
  return baseGroup(name, description, endpoints)
}

export function protocolGroup<const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  description: string,
  ...endpoints: A
): HttpApiGroup.HttpApiGroup<`server.${Name}`, HttpApiEndpoint.AddMiddleware<A[number], ProtocolMiddleware>, false> &
  Defined<A[number]>
export function protocolGroup(
  name: string,
  description: string,
  ...endpoints: GroupEndpoints
): HttpApiGroup.Constraint {
  return baseGroup(name, description, endpoints).middleware(ProtocolMiddleware)
}

export function callerGroup<const Name extends string, const A extends GroupEndpoints>(
  name: Name,
  spec: GroupSpec,
  ...endpoints: A
): HttpApiGroup.HttpApiGroup<
  `server.${Name}`,
  HttpApiEndpoint.AddMiddleware<HttpApiEndpoint.AddMiddleware<A[number], CallerMiddleware>, ProtocolMiddleware>,
  false
> &
  Defined<A[number]>
export function callerGroup(name: string, spec: GroupSpec, ...endpoints: GroupEndpoints): HttpApiGroup.Constraint {
  return baseGroup(name, spec, endpoints).middleware(CallerMiddleware).middleware(ProtocolMiddleware)
}
