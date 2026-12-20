import { assert, describe, it } from "@effect/vitest"
import { redactResponse } from "@vibest/server/middleware/redact-response"
import { Effect, Predicate, Stream } from "effect"
import { HttpServerResponse } from "effect/http"

const encoder = new TextEncoder()

const redact = (text: string) => text.replaceAll("hunter2", "[secret]")

const served = (chunks: ReadonlyArray<string>, contentType: string) =>
  HttpServerResponse.stream(Stream.fromIterable(chunks.map((chunk) => encoder.encode(chunk))), { contentType })

const bodyOf = (response: HttpServerResponse.HttpServerResponse) =>
  Predicate.isTagged(response.body, "Stream")
    ? response.body.stream.pipe(Stream.decodeText, Stream.mkString)
    : Effect.die("not a stream")

describe("redactResponse", () => {
  it.effect("redacts a text stream line by line without adding or changing line ends", () =>
    Effect.gen(function* () {
      const response = redactResponse(served(["a\r\npass hun", "ter2\nlast hunter2"], "text/event-stream"), redact)

      assert.strictEqual(yield* bodyOf(response), "a\r\npass [secret]\nlast [secret]")
    }),
  )

  it("leaves an octet-stream body, such as a file, byte for byte", () => {
    const file = served(["hunter2\r\nno newline"], "application/octet-stream")

    assert.strictEqual(redactResponse(file, redact), file)
  })
})
