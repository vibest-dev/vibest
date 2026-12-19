import { Secret } from "@vibest/core/secret/secret"
import { SESSION_HEADER, VIA_HEADER } from "@vibest/schema/headers"
import { Cause, Effect, Predicate, Stream } from "effect"
import { HttpBody, HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"

const decoder = new TextDecoder()

const SSE_DATA = "data: "

const TEXTUAL = /^text\/|json/i

const redactLine = (line: string, redact: (text: string) => string) =>
  line.startsWith(SSE_DATA) ? `${SSE_DATA}${redact(line.slice(SSE_DATA.length))}` : redact(line)

const redactLines = (text: string, redact: (text: string) => string) =>
  text
    .split("\n")
    .map((line) => redactLine(line, redact))
    .join("\n")

export const redactsFor = (headers: HttpServerRequest.HttpServerRequest["headers"]) =>
  headers[SESSION_HEADER] !== undefined || headers[VIA_HEADER] !== undefined

export const redactResponse = (
  response: HttpServerResponse.HttpServerResponse,
  redact: (text: string) => string,
): HttpServerResponse.HttpServerResponse => {
  const body = response.body

  if (
    !(Predicate.isTagged(body, "Uint8Array") || Predicate.isTagged(body, "Stream")) ||
    !TEXTUAL.test(body.contentType)
  )
    return response

  if (Predicate.isTagged(body, "Uint8Array")) {
    const text = body.text ?? decoder.decode(body.body)
    const redacted = redact(text)

    return redacted === text
      ? response
      : HttpServerResponse.setBody(response, HttpBody.text(redacted, body.contentType))
  }

  return HttpServerResponse.setBody(
    response,
    HttpBody.stream(
      body.stream.pipe(
        Stream.decodeText,
        Stream.mapAccum(
          () => "",
          (rest: string, chunk: string) => {
            const text = rest + chunk
            const end = text.lastIndexOf("\n") + 1

            return [text.slice(end), end === 0 ? [] : [redactLines(text.slice(0, end), redact)]] as const
          },
          { onHalt: (rest) => (rest === "" ? [] : [redactLines(rest, redact)]) },
        ),
        Stream.encodeText,
      ),
      body.contentType,
    ),
  )
}

export const redactResponseLayer = HttpRouter.middleware(
  Effect.gen(function* () {
    const secrets = yield* Secret.Service

    return (effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest

        if (!redactsFor(request.headers)) return yield* effect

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
