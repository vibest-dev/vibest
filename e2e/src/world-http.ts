import http from "node:http"
import path from "node:path"

import type { Schema } from "effect"

import { PROJECT_HEADER, PROTOCOL_HEADER } from "../../packages/schema/src/headers.ts"

const unixHttp = (
  socketPath: string,
  method: string,
  urlPath: string,
  headers: Readonly<Record<string, string>>,
  body?: string,
) =>
  new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        method,
        path: urlPath,
        headers: {
          ...(body !== undefined && {
            "content-type": "application/json",
            "content-length": String(Buffer.byteLength(body)),
          }),
          ...headers,
        },
      },
      (res) => {
        let out = ""
        res.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8")
        })
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: out }))
      },
    )

    req.on("error", reject)

    if (body !== undefined) req.write(body)
    req.end()
  })

const vibestdProtocol = async (socketPath: string) => {
  const ping = await unixHttp(socketPath, "GET", "/api/server/ping", {})
  const parsed = JSON.parse(ping.body) as { protocol?: number }

  return String(parsed.protocol)
}

const cliHeadersAt = async (socketPath: string, repo: string) => {
  const protocol = await vibestdProtocol(socketPath)
  const base = { [PROTOCOL_HEADER]: protocol }
  const located = await unixHttp(socketPath, "GET", `/api/project/location?directory=${encodeURIComponent(repo)}`, base)

  const parsed = JSON.parse(located.body) as { projectId: string }

  return located.status === 200 ? { ...base, [PROJECT_HEADER]: parsed.projectId } : base
}

export const vibestd = async (
  w: { readonly vibestHome: string },
  repo: string,
  method: string,
  urlPath: string,
  body?: Schema.Json,
) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")

  const reply = await unixHttp(
    socketPath,
    method,
    urlPath,
    await cliHeadersAt(socketPath, repo),
    body === undefined ? undefined : JSON.stringify(body),
  )

  const parsed = reply.body.trim() === "" ? undefined : (JSON.parse(reply.body) as unknown)

  return reply.status >= 400 ? { status: reply.status, error: parsed } : { status: reply.status, result: parsed }
}

export const vibestdAs = async (
  w: { readonly vibestHome: string },
  headers: Readonly<Record<string, string>>,
  method: string,
  urlPath: string,
  body?: Schema.Json,
) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")
  const sent = { [PROTOCOL_HEADER]: await vibestdProtocol(socketPath), ...headers }
  const reply = await unixHttp(socketPath, method, urlPath, sent, body === undefined ? undefined : JSON.stringify(body))

  return { status: reply.status, body: reply.body.trim() === "" ? undefined : (JSON.parse(reply.body) as unknown) }
}

export const vibestdEvents = async (w: { readonly vibestHome: string }, repo: string) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")
  const headers = await cliHeadersAt(socketPath, repo)

  const events: Array<{
    readonly type: string
    readonly machine?: string
    readonly data?: {
      readonly session?: {
        readonly sessionId: string
        readonly projectId: string
        readonly status: string
        readonly finishedTurns: number | null
      }
      readonly project?: { readonly projectId: string; readonly status: string }
    }
  }> = []

  const req = http.request(
    {
      socketPath,
      method: "GET",
      path: "/api/event",
      headers,
    },
    (res) => {
      let buf = ""
      res.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8")
        const lines = buf.split("\n")
        buf = lines.pop() ?? ""

        for (const line of lines)
          if (line.startsWith("data:") && line.slice(5).trim() !== "")
            events.push(JSON.parse(line.slice(5)) as (typeof events)[number])
      })
    },
  )

  req.on("error", () => undefined)
  req.end()

  return { events, close: () => req.destroy() }
}
