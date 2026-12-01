import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"

const RETRY_DELAYS_MS = [100, 300, 900]
const ATTEMPT_TIMEOUT_MS = 5000
const NO_CONNECTION = new Set(["ECONNREFUSED", "ENOENT"])

type Attempt =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly retry: boolean; readonly reason: string; readonly detail: string }

const failed = (retry: boolean, reason: string, detail: string): Attempt => ({ ok: false, retry, reason, detail })

const post = (socketPath: string, route: string, headers: Record<string, string>, body: string) =>
  new Promise<Attempt>((resolve) => {
    const signal = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)

    const request = http.request({ socketPath, path: route, method: "POST", headers, signal }, (response) => {
      const chunks: Array<Buffer> = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("error", (error) => resolve(failed(false, "vibest harness hook failed (response)", error.message)))
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8")
        const status = response.statusCode ?? 0

        resolve(
          status >= 200 && status < 300
            ? { ok: true, body: text }
            : failed(status === 503, `vibest harness hook failed (HTTP ${status})`, `http=${status}: ${text}`),
        )
      })
    })

    request.on("error", (error: NodeJS.ErrnoException) => {
      const code = signal.aborted ? "timeout" : (error.code ?? error.name)

      resolve(
        NO_CONNECTION.has(code)
          ? failed(true, "vibestd unreachable", `${code}: ${error.message}`)
          : failed(false, `vibest harness hook failed (${code})`, `${code}: ${error.message}`),
      )
    })

    request.end(body)
  })

const headerOf = (line: string): [string, string] => {
  const colon = line.indexOf(":")

  return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]
}

const identityHeaders = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries([
    ["content-type", "text/plain"],
    ["vibest-protocol", String(PROTOCOL)],
    ["vibest-caller", "session"],
    ["vibest-session-id", env.VIBEST_SESSION_ID ?? ""],
    ["vibest-project-id", env.VIBEST_PROJECT_ID ?? ""],
    ...(env.VIBEST_PROCESS ? [["vibest-process", env.VIBEST_PROCESS]] : []),
  ])

const postWithRetry = async (socketPath: string, route: string, headers: Record<string, string>, body: string) => {
  for (const delay of RETRY_DELAYS_MS) {
    const attempt = await post(socketPath, route, headers, body)

    if (attempt.ok || !attempt.retry) return attempt

    await new Promise((resolve) => setTimeout(resolve, delay))
  }

  return post(socketPath, route, headers, body)
}

export const hook = async (args: ReadonlyArray<string>) => {
  const [route, ...headerLines] = args

  if (route === undefined || !route.startsWith("/")) {
    process.stderr.write("usage: vibest harness hook <route> [header: value]...\n")

    return 2
  }

  const env = process.env
  const home = env.VIBEST_HOME || path.join(os.homedir(), ".vibest")
  const headers = { ...identityHeaders(env), ...Object.fromEntries(headerLines.map(headerOf)) }
  const body = fs.readFileSync(0, "utf8")
  const result = await postWithRetry(path.join(home, "vibest.sock"), route, headers, body)

  if (result.ok) {
    process.stdout.write(result.body)

    return 0
  }

  const line = `${new Date().toISOString()} vibest: ${headers["vibest-harness"] ?? "hook"} ${route} of session ${headers["vibest-session-id"]} did not reach vibestd (${result.detail})\n`
  await fs.promises.appendFile(path.join(home, "vibestd.log"), line).catch(() => undefined)
  process.stderr.write(`${result.reason}\n`)

  return 1
}
