import { InvalidRequest, Unknown } from "@vibest/protocol/errors"
import { InvalidRequestError, SchemaErrorMiddleware, StableSchemaErrorMiddleware } from "@vibest/protocol/middleware"
import { Text } from "@vibest/util/text"
import { Effect, Layer } from "effect"
import { HttpServerResponse } from "effect/http"
import type { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api"
import { HttpApiMiddleware } from "effect/http-api"

const REASON_LIMIT = 1024

const truncateReason = (reason: string) =>
  reason.length <= REASON_LIMIT
    ? reason
    : `${Text.cut(reason, REASON_LIMIT)}... (${reason.length - REASON_LIMIT} more chars)`

const randomRef = () => `err_${Math.random().toString(16).slice(2, 10)}`

const transform =
  <E>(invalid: (fields: { readonly message: string; readonly kind: string }) => E) =>
  (
    error: HttpApiError.HttpApiSchemaError,
    context: { readonly endpoint: HttpApiEndpoint.Top; readonly group: HttpApiGroup.Top },
  ) => {
    const reason = truncateReason(error.cause.message)

    if (error.kind === "Body" || error.kind === "ResponseHeaders") {
      const ref = randomRef()

      return Effect.logError("failed to encode response").pipe(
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
