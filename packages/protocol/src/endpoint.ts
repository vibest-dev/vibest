import { Context } from "effect"
import { OpenApi } from "effect/http-api"

import type { Cli } from "./cli.ts"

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
  readonly project?: "open"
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
            ...(details.project === "open" && { "x-vibest-project": "open" }),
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
