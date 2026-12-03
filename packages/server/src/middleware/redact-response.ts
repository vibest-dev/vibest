import { Secret } from "@vibest/core/secret/secret"
import { CALLER_HEADER } from "@vibest/protocol/protocol"
import { Cause, Effect, Predicate, Stream } from "effect"
import { HttpBody, HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"

const AGENT_CALLERS: ReadonlySet<string | undefined> = new Set(["session", "remote"])

const decoder = new TextDecoder()

const SSE_DATA = "data: "

const redactLine = (line: string, redact: (text: string) => string) =>
  line.startsWith(SSE_DATA) ? `${SSE_DATA}${redact(line.slice(SSE_DATA.length))}` : redact(line)

export const redactResponse = (
  response: HttpServerResponse.HttpServerResponse,
  redact: (text: string) => string,
): HttpServerResponse.HttpServerResponse => {
  const body = response.body

  if (Predicate.isTagged(body, "Uint8Array")) {
    const text = body.text ?? decoder.decode(body.body)
    const redacted = redact(text)

    return redacted === text
      ? response
      : HttpServerResponse.setBody(response, HttpBody.text(redacted, body.contentType))
  }

  if (Predicate.isTagged(body, "Stream"))
    return HttpServerResponse.setBody(
      response,
      HttpBody.stream(
        body.stream.pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.map((line) => `${redactLine(line, redact)}\n`),
          Stream.encodeText,
        ),
        body.contentType,
      ),
    )

  return response
}

export const redactResponseLayer = HttpRouter.middleware(
  Effect.gen(function* () {
    const secrets = yield* Secret.Service

    return (effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest

        if (!AGENT_CALLERS.has(request.headers[CALLER_HEADER])) return yield* effect

        return yield* effect.pipe(
          Effect.map((response) => redactResponse(response, secrets.redactJson)),
          Effect.catchCause((cause) =>
            HttpServerError.causeResponse(cause).pipe(
              Effect.flatMap(([response]) =>
                Effect.failCause(Cause.combine(cause, Cause.die(redactResponse(response, secrets.redactJson)))),
              ),
            ),
          ),
        )
      })
  }),
  { global: true },
)
