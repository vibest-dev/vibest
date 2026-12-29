import { Buffer } from "buffer"

import { describe, expect, it } from "vitest"

import { SseResponse } from "./sse.ts"

const bytes = (s: string): Uint8Array => Buffer.from(s, "utf8")

describe("SseResponse", () => {
  it("reads events split anywhere, including inside a multi-byte character", () => {
    const whole = bytes(
      'HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n: keep-alive\n\ndata: {"type":"project.updated","environmentId":"a","name":"é"}\n\ndata: {"type":"environment.removed","environmentId":"a","data":{"environmentId":"m"}}\n\n',
    )

    const sse = new SseResponse()
    const frames = [...whole].flatMap((b) => sse.push(Uint8Array.of(b)))

    expect(sse.status).toBe(200)
    expect(frames).toEqual(
      JSON.parse(
        '[{"result":[{"type":"project.updated","environmentId":"a","name":"é"}]},{"result":[{"type":"environment.removed","environmentId":"a","data":{"environmentId":"m"}}]}]',
      ),
    )
  })

  it("turns a named failure event into an error frame", () => {
    const sse = new SseResponse()

    const frames = sse.push(bytes('HTTP/1.1 200 OK\r\n\r\nevent: failure\ndata: {"_tag":"EventDeliveryFailed"}\n\n'))

    expect(frames.map((f) => f.error?._tag)).toEqual(["EventDeliveryFailed"])
  })

  it("keeps the kind of a refused request and the version that refused it, and never its message", () => {
    const sse = new SseResponse()

    const refused =
      '{"_tag":"ProtocolRejected","protocol":7,"version":"0.0.1","message":"vibestd is older (0.0.1); run vibest upgrade"}'

    expect(sse.push(bytes(`HTTP/1.1 409 Conflict\r\n\r\n${refused}`))).toEqual([])
    expect(sse.status).toBe(409)
    expect(sse.refusal()).toEqual({ tag: "ProtocolRejected", version: "0.0.1", protocol: 7, generation: null })
  })

  it("keeps the generation of a generation mismatch refusal", () => {
    const sse = new SseResponse()

    const refused = '{"_tag":"ProtocolRejected","protocol":75,"generation":44,"version":"0.0.1","message":"gen"}'

    expect(sse.push(bytes(`HTTP/1.1 409 Conflict\r\n\r\n${refused}`))).toEqual([])
    expect(sse.refusal()).toEqual({ tag: "ProtocolRejected", version: "0.0.1", protocol: 75, generation: 44 })
  })

  it("has no kind or version for a refusal that is not JSON or names none", () => {
    const plain = new SseResponse()
    const untagged = new SseResponse()

    plain.push(bytes("HTTP/1.1 502 Bad Gateway\r\n\r\nbad gateway"))
    untagged.push(bytes('HTTP/1.1 401 Unauthorized\r\n\r\n{"message":"invalid bearer token"}'))

    expect(plain.refusal()).toEqual({ tag: "", version: "", protocol: 0, generation: null })
    expect(untagged.refusal()).toEqual({ tag: "", version: "", protocol: 0, generation: null })
  })
})
