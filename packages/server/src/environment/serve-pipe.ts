import { PIPE_BASE } from "@vibest/client/pipe"
import {
  encodeFrame,
  FRAME_PING,
  FRAME_PONG,
  FRAME_REQ_DATA,
  FRAME_REQ_END,
  FRAME_REQ_HEAD,
  FRAME_RES_DATA,
  FRAME_RES_END,
  FRAME_RES_HEAD,
  FRAME_RST,
  FrameParser,
  PIPE_MAGIC,
  type PipeFrame,
  ReqHeadSchema,
  ResHeadSchema,
} from "@vibest/client/pipe-frame"
import { Forbidden } from "@vibest/protocol/errors"
import type { Environment } from "@vibest/schema/environment"
import { AUTHORIZATION_HEADER, HEADERS, VIA_HEADER, viaOf } from "@vibest/schema/headers"
import { Effect, FiberMap, Option, Predicate, Result, Schema, Stream } from "effect"
import { HttpBody, type HttpClient, HttpClientRequest, HttpMethod } from "effect/http"
import type * as Socket from "effect/socket/Socket"

type Head = typeof ReqHeadSchema.Type

const PING_PATH = "/api/server/ping"
const PATH = /^\/[\x21-\x7e]*$/
const HEADER_NAME = /^[a-z0-9!#$%&'*+.^_`|~-]+$/
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/

const FRAMING = new Set([
  "connection",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
])

const IDENTITY = new Set([AUTHORIZATION_HEADER, "cookie", "origin"])

const VIBEST: ReadonlySet<string> = new Set(HEADERS.map((header) => header.name))

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()
const decodeHead = Schema.decodeUnknownOption(ReqHeadSchema)
const encodeHead = Schema.encodeSync(ResHeadSchema)

const joined = (chunks: ReadonlyArray<Uint8Array>) => {
  const merged = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0))
  let at = 0

  for (const chunk of chunks) {
    merged.set(chunk, at)
    at += chunk.byteLength
  }

  return merged
}

type Admitted = Result.Result<Readonly<Record<string, string>>, string>

const carried = (head: Head) => {
  const headers = head.headers.map(([name, value]) => [name.toLowerCase(), value] as const)

  return headers.some(([name, value]) => !HEADER_NAME.test(name) || !HEADER_VALUE.test(value))
    ? undefined
    : headers.filter(([name]) => !FRAMING.has(name))
}

export const admitted =
  (guest: Environment.Id) =>
  (head: Head): Admitted => {
    const refusal = Result.fail(`a call over this connection must say it comes from ${guest}`)
    const headers = carried(head)
    const via = headers?.filter(([name]) => name === VIA_HEADER)

    if (headers === undefined || via === undefined) return refusal

    if (via.length === 1 && via[0]![1] === viaOf(guest)) return Result.succeed(Object.fromEntries(headers))

    return via.length === 0 && head.method === "GET" && head.path === PING_PATH
      ? Result.succeed(Object.fromEntries(headers.filter(([name]) => !VIBEST.has(name))))
      : refusal
  }

export const admittedDevice = (head: Head): Admitted => {
  const headers = carried(head)

  return headers === undefined
    ? Result.fail("a header of this call cannot be read")
    : Result.succeed(Object.fromEntries(headers.filter(([name]) => !IDENTITY.has(name))))
}

export const servePipe = (socket: Socket.Socket, admit: (head: Head) => Admitted, http: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    const reader = yield* socket.reader
    const writer = yield* socket.writer
    const answers = yield* FiberMap.make<number>()
    const requests = new Map<number, { readonly head: Head; readonly body: Array<Uint8Array> }>()
    const parser = new FrameParser()

    const write = (type: number, streamId: number, payload?: Uint8Array) =>
      writer.write(encodeFrame(type, streamId, payload))

    const reset = (streamId: number, message: string) => write(FRAME_RST, streamId, textEncoder.encode(message))

    const respond = <E>(
      streamId: number,
      status: number,
      headers: ReadonlyArray<readonly [string, string]>,
      body: Stream.Stream<Uint8Array, E>,
    ) =>
      write(FRAME_RES_HEAD, streamId, textEncoder.encode(encodeHead({ status, headers }))).pipe(
        Effect.andThen(Stream.runForEach(body, (chunk) => write(FRAME_RES_DATA, streamId, chunk))),
        Effect.andThen(write(FRAME_RES_END, streamId)),
      )

    const answer = (streamId: number, head: Head, body: Uint8Array) =>
      Effect.gen(function* () {
        const admission = admit(head)

        if (Result.isFailure(admission) || !HttpMethod.isHttpMethod(head.method) || !PATH.test(head.path)) {
          const refusal = new Forbidden({
            method: `${head.method} ${head.path}`,
            message: Result.isFailure(admission) ? admission.failure : "this call cannot be read",
          })

          return yield* respond(
            streamId,
            403,
            [["content-type", "application/json"]],
            Stream.succeed(textEncoder.encode(JSON.stringify(refusal))),
          )
        }

        const headers = admission.success

        const request = HttpClientRequest.make(head.method)(`${PIPE_BASE}${head.path}`).pipe(
          body.byteLength === 0
            ? (bare) => bare
            : HttpClientRequest.setBody(HttpBody.uint8Array(body, headers["content-type"])),
          HttpClientRequest.setHeaders(headers),
        )

        const response = yield* http.execute(request)
        yield* respond(streamId, response.status, Object.entries(response.headers), response.stream)
      }).pipe(
        Effect.catch((error) => reset(streamId, error.message)),
        Effect.ignore,
      )

    const receive = ({ type, streamId, payload }: PipeFrame) => {
      const request = requests.get(streamId)

      switch (type) {
        case FRAME_PING:
          return write(FRAME_PONG, 0)
        case FRAME_REQ_HEAD: {
          const head = decodeHead(textDecoder.decode(payload))

          if (Option.isNone(head)) return reset(streamId, "malformed request head")

          requests.set(streamId, { head: head.value, body: [] })

          return Effect.void
        }

        case FRAME_REQ_DATA:
          request?.body.push(payload)

          return Effect.void
        case FRAME_REQ_END:
          requests.delete(streamId)

          return request === undefined
            ? Effect.void
            : FiberMap.run(answers, streamId, answer(streamId, request.head, joined(request.body)))
        case FRAME_RST:
          requests.delete(streamId)

          return FiberMap.remove(answers, streamId)
      }

      return Effect.void
    }

    yield* writer.write(PIPE_MAGIC)

    for (;;)
      for (const chunk of yield* reader.pull) {
        const parsed = parser.push(Predicate.isString(chunk) ? textEncoder.encode(chunk) : chunk)

        if (parsed.magic === "mismatch") return

        yield* Effect.forEach(parsed.frames, receive, { discard: true })
      }
  }).pipe(Effect.scoped, Effect.ignore)
