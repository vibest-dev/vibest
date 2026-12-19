import type { Files } from "@vibest/core/files"
import { Stream } from "effect"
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
