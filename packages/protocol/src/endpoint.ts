import type { Context } from "effect"
import { OpenApi } from "effect/http-api"

export interface Annotatable<E> {
  readonly identifier: string
  readonly annotateMerge: (annotations: Context.Context<never>) => E
}

export const described =
  (summary: string, description?: string) =>
  <E extends Annotatable<E>>(endpoint: E): E =>
    endpoint.annotateMerge(
      OpenApi.annotations({
        identifier: endpoint.identifier,
        summary,
        ...(description !== undefined && { description }),
      }),
    )
