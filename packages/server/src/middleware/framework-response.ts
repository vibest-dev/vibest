import { EndpointNotFound, UnknownError, UnsupportedMediaType } from "@vibest/protocol/errors"
import { Cause, Effect, Predicate, Schema } from "effect"
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"

const respond = HttpServerResponse.schemaJson(Schema.Union([UnknownError, EndpointNotFound, UnsupportedMediaType]))

const randomRef = () => `err_${Math.random().toString(16).slice(2, 10)}`

const pathOf = (url: string) => url.split("?", 1)[0]!

export const frameworkResponseLayer = HttpRouter.middleware(
  (effect) =>
    effect.pipe(
      Effect.flatMap((response) =>
        response.status === 415
          ? Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
              respond(new UnsupportedMediaType({ contentType: request.headers["content-type"] ?? "" }), {
                status: 415,
              }).pipe(Effect.orDie),
            )
          : Effect.succeed(response),
      ),
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          const [response] = yield* HttpServerError.causeResponse(cause)

          if (!Predicate.isTagged(response.body, "Empty") || (response.status !== 404 && response.status !== 500))
            return yield* Effect.failCause(cause)

          const request = yield* HttpServerRequest.HttpServerRequest

          if (response.status === 404) {
            const body = yield* respond(new EndpointNotFound({ method: request.method, path: pathOf(request.url) }), {
              status: 404,
            }).pipe(Effect.orDie)

            return yield* Effect.failCause(Cause.combine(cause, Cause.die(body)))
          }

          const ref = randomRef()
          yield* Effect.logError("request failed", cause).pipe(
            Effect.annotateLogs({ ref, route: `${request.method} ${request.url}` }),
          )

          const body = yield* respond(
            new UnknownError({
              message: "Server failed to handle the request. Check server logs for details.",
              ref,
            }),
            { status: 500 },
          ).pipe(Effect.orDie)

          return yield* Effect.failCause(Cause.combine(cause, Cause.die(body)))
        }),
      ),
    ),
  { global: true },
)
