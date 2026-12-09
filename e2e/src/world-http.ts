import http from "node:http"
import path from "node:path"

import type { Schema } from "effect"

import { CALLER_HEADER, PROJECT_HEADER, PROTOCOL_HEADER } from "../../packages/schema/src/headers.ts"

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

const firstSseEvent = (socketPath: string, urlPath: string, headers: Readonly<Record<string, string>>) =>
  new Promise<{ readonly status: number; readonly data: unknown }>((resolve, reject) => {
    let settled = false

    const finish = (err?: Error, value?: { readonly status: number; readonly data: unknown }) => {
      if (settled) return
      settled = true
      req.destroy()

      if (err !== undefined) reject(err)
      else resolve(value!)
    }

    const req = http.request({ socketPath, method: "GET", path: urlPath, headers }, (res) => {
      const status = res.statusCode ?? 0
      let buf = ""
      res.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8")

        if (status >= 400) return

        for (const line of buf.split("\n")) {
          if (!line.startsWith("data:")) continue
          const payload = line.slice(5).trim()

          if (payload === "") continue
          finish(undefined, { status, data: JSON.parse(payload) as unknown })

          return
        }
      })
      res.on("end", () => {
        if (settled) return

        if (status >= 400) finish(new Error(`${urlPath} (${status}): ${buf}`))
        else finish(new Error(`${urlPath} ended before first SSE event`))
      })
    })

    req.on("error", (e) => finish(e))
    req.end()
  })

const vibestdProtocol = async (socketPath: string) => {
  const ping = await unixHttp(socketPath, "GET", "/api/server/ping", {})
  const parsed = JSON.parse(ping.body) as { protocol?: number }

  return String(parsed.protocol)
}

const cliHeadersAt = async (socketPath: string, repo: string) => {
  const protocol = await vibestdProtocol(socketPath)
  const base = { [PROTOCOL_HEADER]: protocol, [CALLER_HEADER]: "user" }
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

export const vibestdFirstEventAs = async (
  w: { readonly vibestHome: string },
  headers: Readonly<Record<string, string>>,
  urlPath: string,
) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")

  return (
    await firstSseEvent(socketPath, urlPath, { [PROTOCOL_HEADER]: await vibestdProtocol(socketPath), ...headers })
  ).data
}

export const vibestdWatch = async (w: { readonly vibestHome: string }, repo: string) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")
  const reply = await firstSseEvent(socketPath, "/api/watch", await cliHeadersAt(socketPath, repo))

  return reply.data
}

export const vibestdWatchEvents = async (w: { readonly vibestHome: string }, repo: string) => {
  const socketPath = path.join(w.vibestHome, "vibest.sock")
  const headers = await cliHeadersAt(socketPath, repo)

  const events: Array<{
    readonly _tag: string
    readonly machine?: string
    readonly harness?: { readonly id: string }
  }> = []

  const req = http.request(
    {
      socketPath,
      method: "GET",
      path: "/api/watch",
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
