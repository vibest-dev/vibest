import type { Socket } from "net"

import { expect, it } from "vitest"

import { exchange, requestText, responseOf } from "./raw-http.ts"

const bytes = (text: string) => new TextEncoder().encode(text)

it("writes an HTTP/1.0 request whose content-length counts UTF-8 bytes", () => {
  expect(requestText("/api/x", { method: "POST", headers: { authorization: "Bearer t" }, body: '{"a":"é"}' })).toBe(
    'POST /api/x HTTP/1.0\r\nconnection: close\r\nauthorization: Bearer t\r\ncontent-length: 10\r\n\r\n{"a":"é"}',
  )
  expect(requestText("/api/y", { method: "GET", headers: {} })).toBe("GET /api/y HTTP/1.0\r\nconnection: close\r\n\r\n")
})

it("reads the status and the body, plain or chunked", () => {
  expect(responseOf(bytes('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{"é":1}'))).toEqual({
    status: 200,
    text: '{"é":1}',
  })
  expect(
    responseOf(bytes("HTTP/1.1 409 Conflict\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n")),
  ).toEqual({
    status: 409,
    text: "abcde",
  })
  expect(() => responseOf(bytes("HTTP/1.1 200"))).toThrow()
})

it("reads a response split over several reads until the peer closes, then closes the socket", async () => {
  const parts = [bytes("HTTP/1.1 200 OK\r\n\r"), bytes('\n{"ok":'), bytes("true}")]
  let closed = false

  const socket: Socket = {
    write: async () => undefined,
    read: async () => parts.shift() ?? null,
    close: () => void (closed = true),
  }

  expect(await exchange(socket, "/", { method: "GET", headers: {} })).toEqual({ status: 200, text: '{"ok":true}' })
  expect(closed).toBe(true)
})
