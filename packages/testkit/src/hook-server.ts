import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

import { afterAll, beforeAll } from "@effect/vitest"

export interface Recorded {
  readonly method: string
  readonly path: string
  readonly headers: http.IncomingHttpHeaders
  readonly body: string
}

type Responder = (req: Recorded) => { readonly status: number; readonly body?: string }

export const hookServer = (files: Readonly<Record<string, string>>, prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))

  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }

  const sockPath = path.join(dir, "vibest.sock")
  const recorded: Array<Recorded> = []
  let responder: Responder = () => ({ status: 204 })

  const server = http.createServer((req, res) => {
    const chunks: Array<Buffer> = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const entry: Recorded = {
        method: req.method ?? "",
        path: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }

      recorded.push(entry)
      const reply = responder(entry)
      res.writeHead(reply.status, reply.body === undefined ? {} : { "content-type": "application/json" })
      res.end(reply.body ?? "")
    })
  })

  beforeAll(
    () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen(sockPath, () => resolve())
      }),
  )

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  return {
    dir,
    recorded,
    respond: (next: Responder) => {
      responder = next
    },
  }
}
