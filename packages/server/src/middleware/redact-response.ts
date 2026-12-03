import { Predicate, Stream } from "effect"
import { HttpBody, HttpServerResponse } from "effect/http"

const decoder = new TextDecoder()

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
          Stream.map((line) => `${redact(line)}\n`),
          Stream.encodeText,
        ),
        body.contentType,
      ),
    )

  return response
}
