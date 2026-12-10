import { type Cause, Schema, Stream } from "effect"
import { HttpServerResponse } from "effect/http"

export const sseFrame = (json: string) => `data: ${json}\n\n`

const KEEPALIVE = ": keepalive\n\n"

export const sseResponse = <E, I>(error: Schema.Codec<E, I>) => {
  const encodeFailure = Schema.encodeSync(
    Schema.fromJsonString(Schema.toCodecJson(Schema.Cause(error, Schema.Defect()))),
  )

  const failureFrame = (cause: Cause.Cause<E>) =>
    `event: effect/http-api/stream/failure\ndata: ${encodeFailure(cause)}\n\n`

  return (frames: Stream.Stream<string, E>) =>
    HttpServerResponse.stream(
      Stream.merge(
        frames.pipe(Stream.catchCause((cause) => Stream.make(failureFrame(cause)))),
        Stream.tick("15 seconds").pipe(
          Stream.drop(1),
          Stream.map(() => KEEPALIVE),
        ),
        { haltStrategy: "left" },
      ).pipe(Stream.encodeText),
      { contentType: "text/event-stream" },
    )
}
