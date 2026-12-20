import { Buffer } from "buffer"
import type { Socket } from "net"

export interface HttpRequest {
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
}

export interface HttpResponse {
  readonly status: number
  readonly text: string
}

const CRLF = [13, 10]
const HEAD_END = [13, 10, 13, 10]

const indexOf = (bytes: Uint8Array, needle: readonly number[], from = 0): number => {
  for (let i = from; i + needle.length <= bytes.length; i++) {
    if (needle.every((b, j) => bytes[i + j] === b)) return i
  }

  return -1
}

const joined = (parts: readonly Uint8Array[]): Uint8Array => {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))

  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0)

  return all
}

const utf8 = (bytes: Uint8Array): string => Buffer.from(bytes.slice()).toString("utf8")

export const requestText = (path: string, { method = "GET", headers = {}, body }: HttpRequest): string => {
  const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`)
  const length = body === undefined ? "" : `content-length: ${Buffer.from(body).length}\r\n`

  return `${method} ${path} HTTP/1.0\r\nconnection: close\r\n${lines.join("")}${length}\r\n${body ?? ""}`
}

const unchunked = (bytes: Uint8Array): Uint8Array => {
  const parts: Uint8Array[] = []

  for (let at = 0; ;) {
    const line = indexOf(bytes, CRLF, at)
    const size = line < 0 ? 0 : parseInt(utf8(bytes.subarray(at, line)), 16)

    if (!(size > 0)) return joined(parts)

    parts.push(bytes.subarray(line + 2, line + 2 + size))
    at = line + 2 + size + 2
  }
}

export const responseOf = (bytes: Uint8Array): HttpResponse => {
  const end = indexOf(bytes, HEAD_END)

  if (end < 0) throw new Error("vibestd closed the connection before it answered")

  const head = utf8(bytes.subarray(0, end))
  const body = bytes.subarray(end + HEAD_END.length)
  const chunked = /^transfer-encoding:\s*chunked\s*$/im.test(head)

  return { status: Number(head.split(" ")[1]) || -1, text: utf8(chunked ? unchunked(body) : body) }
}

export interface HttpClient {
  readonly send: (path: string, request?: HttpRequest) => Promise<HttpResponse>
  readonly open: (path: string, request?: HttpRequest) => Promise<Socket>
}

export const httpClient = (connect: () => Promise<Socket>): HttpClient => {
  const open = async (path: string, request: HttpRequest = {}): Promise<Socket> => {
    const socket = await connect()

    try {
      await socket.write(requestText(path, request))
    } catch (error) {
      socket.close()
      throw error
    }

    return socket
  }

  const send = async (path: string, request: HttpRequest = {}): Promise<HttpResponse> => {
    const socket = await open(path, request)
    const read: Uint8Array[] = []

    try {
      for (let bytes = await socket.read(); bytes !== null; bytes = await socket.read()) read.push(bytes)
    } finally {
      socket.close()
    }

    return responseOf(joined(read))
  }

  return { send, open }
}
