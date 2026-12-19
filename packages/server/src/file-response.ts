import type { Files } from "@vibest/core/files"
import { Effect, Result, Stream } from "effect"
import { type HttpServerRequest, HttpServerResponse } from "effect/http"

export * as FileResponse from "./file-response.ts"

type Range = { readonly start: number; readonly end: number } | "unsatisfiable" | undefined

export const parseRange = (header: string | undefined, size: number): Range => {
  const match = header === undefined ? null : /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header.trim())

  if (match === null || (match[1] === "" && match[2] === "")) return undefined

  if (match[1] === "") {
    const suffix = Number(match[2])

    return suffix === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(size - suffix, 0), end: size - 1 }
  }

  const start = Number(match[1])
  const end = match[2] === "" ? size - 1 : Number(match[2])

  return start > end || start >= size ? "unsatisfiable" : { start, end: Math.min(end, size - 1) }
}

const utf8 = new TextDecoder("utf-8", { fatal: true })

const encoder = new TextEncoder()

const BYTE_CHUNK = 0x8000

const asBytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))

const asByteText = (bytes: Uint8Array) =>
  Array.from({ length: Math.ceil(bytes.length / BYTE_CHUNK) }, (_, index) =>
    String.fromCharCode(...bytes.subarray(index * BYTE_CHUNK, (index + 1) * BYTE_CHUNK)),
  ).join("")

export const redactBytes = (bytes: Uint8Array, redact: (text: string) => string): Uint8Array => {
  const text = Result.try(() => utf8.decode(bytes))

  if (Result.isSuccess(text)) {
    const redacted = redact(text.success)

    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? String.fromCharCode(0xfeff) : ""

    return redacted === text.success ? bytes : encoder.encode(bom + redacted)
  }

  const raw = asByteText(bytes)
  const redacted = redact(raw)

  return redacted === raw ? bytes : asBytes(redacted)
}

export const redacted = (file: Files.Opened, redact: (text: string) => string) =>
  Stream.mkUint8Array(file.stream(0, file.size)).pipe(
    Effect.orDie,
    Effect.map((bytes): Files.Opened => {
      const shown = redactBytes(bytes, redact)

      return {
        size: shown.length,
        modifiedAt: file.modifiedAt,
        stream: (offset, length) => Stream.make(shown.subarray(offset, offset + length)),
      }
    }),
  )

const bare = (etag: string) => etag.trim().replace(/^w\//i, "")

export const serve = (request: HttpServerRequest.HttpServerRequest, file: Files.Opened) => {
  const etag = `W/"${file.size.toString(16)}-${(file.modifiedAt ?? 0).toString(16)}"`
  const lastModified = file.modifiedAt === undefined ? undefined : new Date(file.modifiedAt).toUTCString()

  const validators = {
    "cache-control": "private, no-cache",
    etag,
    ...(lastModified !== undefined && { "last-modified": lastModified }),
  }

  const ifNoneMatch = request.headers["if-none-match"]

  if (ifNoneMatch !== undefined && ifNoneMatch.split(",").some((tag) => tag.trim() === "*" || bare(tag) === bare(etag)))
    return HttpServerResponse.empty({ status: 304, headers: validators })

  const ifRange = request.headers["if-range"]

  const range =
    ifRange === undefined || bare(ifRange) === bare(etag) ? parseRange(request.headers.range, file.size) : undefined

  if (range === "unsatisfiable")
    return HttpServerResponse.empty({
      status: 416,
      headers: { "accept-ranges": "bytes", "content-range": `bytes */${file.size}` },
    })

  const offset = range?.start ?? 0
  const length = range === undefined ? file.size : range.end - range.start + 1

  return HttpServerResponse.stream(length === 0 ? Stream.empty : file.stream(offset, length), {
    status: range === undefined ? 200 : 206,
    contentType: "application/octet-stream",
    contentLength: length,
    headers: {
      ...validators,
      "accept-ranges": "bytes",
      ...(range !== undefined && { "content-range": `bytes ${range.start}-${range.end}/${file.size}` }),
    },
  })
}
