import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import url from "node:url"

import { Effect, Schedule } from "effect"

const CLAUDE_TYPES_PIN = "e57d9b7ab960f16828911520e991df989ca2c3f1"
export const CLAUDE_TYPES_SHA256 = "182706f36df66d3d25a204b994f1c1a0d704a7069f6a3888735e29b290e328cd"
export const CLAUDE_TYPES_URL = `https://raw.githubusercontent.com/anthropics/claude-code/${CLAUDE_TYPES_PIN}/mods/types/claude-code.d.ts`
export const CLAUDE_TYPES_CACHE = ".cache/claude-code.d.ts"

export const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex")

export type PrepareClaudeTypes = {
  readonly cachePath: string
  readonly expectedSha256: string
  readonly url: string
  readonly fetch: (url: string) => Promise<Response>
}

const readIfVerified = (file: string, expected: string): Uint8Array | undefined => {
  if (!fs.existsSync(file)) return undefined
  const bytes = fs.readFileSync(file)

  return sha256(bytes) === expected ? bytes : undefined
}

const refused = (url: string, status: number) => new Error(`claude-code types fetch ${url} returned ${status}`)

const busy = (status: number) => status === 429 || status >= 500

const download = async ({ fetch, url }: PrepareClaudeTypes): Promise<Uint8Array> => {
  const response = await Effect.tryPromise({
    try: async () => {
      const answer = await fetch(url)

      if (busy(answer.status)) throw refused(url, answer.status)

      return answer
    },
    catch: (cause) => cause,
  }).pipe(Effect.retry({ times: 3, schedule: Schedule.exponential("500 millis") }), Effect.runPromise)

  if (!response.ok) throw refused(url, response.status)

  return new Uint8Array(await response.arrayBuffer())
}

export const prepareClaudeTypes = async (options: PrepareClaudeTypes): Promise<"reused" | "acquired"> => {
  const expected = options.expectedSha256

  if (readIfVerified(options.cachePath, expected)) return "reused"
  fs.rmSync(options.cachePath, { force: true })
  const fetched = await download(options)

  if (sha256(fetched) !== expected) throw new Error(`claude-code types from ${options.url} failed checksum ${expected}`)
  fs.mkdirSync(path.dirname(options.cachePath), { recursive: true })
  const tmp = `${options.cachePath}.${process.pid}.tmp`
  fs.writeFileSync(tmp, fetched)
  fs.renameSync(tmp, options.cachePath)

  if (!readIfVerified(options.cachePath, expected)) {
    fs.rmSync(options.cachePath, { force: true })
    throw new Error("claude-code types cache failed checksum after write")
  }

  return "acquired"
}

const invoked = process.argv[1] !== undefined && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)

if (invoked) {
  const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
  prepareClaudeTypes({
    cachePath: path.join(root, CLAUDE_TYPES_CACHE),
    expectedSha256: CLAUDE_TYPES_SHA256,
    url: CLAUDE_TYPES_URL,
    fetch: (url) => fetch(url, { signal: AbortSignal.timeout(30_000) }),
  }).catch((cause: unknown) => {
    console.error(cause instanceof Error ? cause.message : cause)
    process.exit(1)
  })
}
