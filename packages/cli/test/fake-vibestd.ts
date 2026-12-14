import http from "node:http"

import { tempDirectory } from "@vibest/core/fakes/directory"
import { PROTOCOL } from "@vibest/schema/version"
import { Effect, Path, Schema } from "effect"

import { VERSION } from "../src/version.ts"
import { runVibest } from "./run.ts"

export const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Array<Buffer> = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
  })

export const replyJson = (res: http.ServerResponse, body: Schema.Json, status = 200) => {
  const text = JSON.stringify(body)
  res.writeHead(status, { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) })
  res.end(text)
}

export const fakeVibestd = (
  home: string,
  capabilities: Record<string, boolean>,
  route: (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => void | Promise<void>,
) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://vibest")

    if (req.method === "GET" && url.pathname === "/api/server/ping")
      return replyJson(res, { protocol: PROTOCOL, version: VERSION, runtimes: [], capabilities })

    return route(req, res, url)
  })

  return Effect.acquireRelease(
    Effect.callback<void>((resume) => void server.listen(`${home}/vibest.sock`, () => resume(Effect.void))),
    () => Effect.sync(() => server.close()),
  )
}

export const vibestInTempHome = (prefix: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const home = yield* tempDirectory(prefix)

    return yield* runVibest(home, { HOME: home, VIBEST_HOME: path.join(home, "vibest") }, args)
  })
