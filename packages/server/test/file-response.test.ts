import { assert, describe, it } from "@effect/vitest"
import { FileResponse } from "@vibest/server/file-response"
import { Stream } from "effect"
import { HttpServerRequest } from "effect/http"

const file = {
  size: 10,
  modifiedAt: 0x1000,
  stream: (offset: number, length: number) => Stream.make(new Uint8Array(length).fill(offset)),
}

const ETAG = 'W/"a-1000"'

const request = (headers: Record<string, string>) =>
  HttpServerRequest.fromWeb(new Request("http://localhost/api/fs/read?path=notes.md", { headers }))

const answer = (headers: Record<string, string> = {}) => FileResponse.serve(request(headers), file)

describe("FileResponse", () => {
  it("answers the whole file with its validators", () => {
    const response = answer()

    assert.strictEqual(response.status, 200)
    assert.strictEqual(response.headers.etag, ETAG)
    assert.strictEqual(response.headers["last-modified"], new Date(0x1000).toUTCString())
    assert.strictEqual(response.headers["accept-ranges"], "bytes")
  })

  it("answers 304 when If-None-Match holds the ETag", () => {
    assert.strictEqual(answer({ "if-none-match": ETAG }).status, 304)
    assert.strictEqual(answer({ "if-none-match": 'W/"other"' }).status, 200)
  })

  it("answers one range with 206, an unsatisfiable one with 416", () => {
    const partial = answer({ range: "bytes=2-4" })

    assert.strictEqual(partial.status, 206)
    assert.strictEqual(partial.headers["content-range"], "bytes 2-4/10")
    assert.strictEqual(answer({ range: "bytes=-3" }).headers["content-range"], "bytes 7-9/10")

    const refused = answer({ range: "bytes=20-" })

    assert.strictEqual(refused.status, 416)
    assert.strictEqual(refused.headers["content-range"], "bytes */10")
  })

  it("serves the whole file when If-Range names another version", () => {
    assert.strictEqual(answer({ range: "bytes=2-4", "if-range": 'W/"old"' }).status, 200)
  })
})
