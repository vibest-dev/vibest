import { InvalidRequest, Unknown } from "@vibest/protocol/errors"
import { InvalidRequestError, SchemaErrorMiddleware, StableSchemaErrorMiddleware } from "@vibest/protocol/middleware"
import { Effect, Layer, Random } from "effect"
import { HttpServerResponse } from "effect/http"
import type { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"
import { HttpApiMiddleware } from "effect/http-api"

const transform =
  <E>(invalid: (fields: { readonly message: string; readonly kind: string }) => E) =>
  (
    error: HttpApiError.HttpApiSchemaError,
    context: { readonly endpoint: HttpApiEndpoint.Top; readonly group: HttpApiGroup.Top },
  ) => {
    const reason = error.cause.message

    if (error.kind === "Body" || error.kind === "ResponseHeaders") {
      return Effect.gen(function* () {
        const ref = `err_${(yield* Random.next).toString(16).slice(2, 10)}`

        return yield* Effect.logError("failed to encode response").pipe(
          Effect.annotateLogs({
            ref,
            kind: error.kind,
            endpoint: `${context.group.identifier}.${context.endpoint.identifier}`,
            route: `${context.endpoint.method} ${context.endpoint.path}`,
          }),
          Effect.as(
            HttpServerResponse.jsonUnsafe(
              new Unknown({
                message: "Server failed to encode its response. Check server logs for details.",
                ref,
              }),
              { status: 500 },
            ),
          ),
        )
      })
    }

    return Effect.fail(invalid({ message: reason, kind: error.kind }))
  }

export const schemaErrorLayer = Layer.mergeAll(
  HttpApiMiddleware.layerSchemaErrorTransform(
    SchemaErrorMiddleware,
    transform((fields) => new InvalidRequest(fields)),
  ),
  HttpApiMiddleware.layerSchemaErrorTransform(
    StableSchemaErrorMiddleware,
    transform((fields) => new InvalidRequestError(fields)),
  ),
)
