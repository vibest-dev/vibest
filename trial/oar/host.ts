import childProcess from "node:child_process"
import fs from "node:fs"
import http from "node:http"

import type { InstallationSnapshot, Runtime, Session, SessionOptions } from "@botiverse/oar"

export type Agent = "claude" | "pi" | "opencode" | "grok"

export interface HostConfig {
  readonly agent: Agent
  readonly socket: string
  readonly log: string
  readonly options: SessionOptions
  readonly piArgs?: ReadonlyArray<string>
}

export type Loaders = Partial<Record<Agent, (config?: HostConfig) => Promise<Runtime>>>

export const loadClaude = async () => (await import("@botiverse/oar/runtimes/claude")).claudeRuntime as Runtime
export const loadOpencode = async () => (await import("@botiverse/oar/runtimes/opencode")).opencodeRuntime as Runtime
export const loadGrok = async () => (await import("@botiverse/oar/runtimes/grok")).grokRuntime as Runtime

const failure = (error: unknown) =>
  error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack, cause: String(error.cause ?? "") }
    : { name: "unknown", message: String(error) }

const run = async (config: HostConfig, loaders: Loaders) => {
  const line = (entry: object) => fs.appendFileSync(config.log, `${JSON.stringify({ t: Date.now(), ...entry })}\n`)
  process.on("uncaughtException", (error) => line({ kind: "uncaught", error: failure(error) }))
  process.on("unhandledRejection", (error) => line({ kind: "unhandled", error: failure(error) }))

  let session: Session
  let installation: InstallationSnapshot

  try {
    const runtime = await loaders[config.agent]!(config)
    installation = await runtime.installation!()
    line({ kind: "installation", installation })

    if (installation.kind !== "available") throw new Error(`not available: ${JSON.stringify(installation)}`)
    session = await runtime.session(installation, config.options)
  } catch (error) {
    line({ kind: "open-failed", error: failure(error) })
    process.exit(1)
  }

  const { promptAndWait } = await import("@botiverse/oar/observe")
  const cursor = { sessionId: session.id, afterSeq: -1 }
  session.events((event) => line({ kind: "event", event }), { cursor })
  session.rawEvents((record) => fs.appendFileSync(`${config.log}.raw`, `${JSON.stringify(record)}\n`), cursor)

  const operations: Record<string, (...args: Array<never>) => unknown> = {
    info: () => ({
      id: session.id,
      pid: process.pid,
      bun: process.versions.bun,
      node: process.versions.node,
      has: ["steer", "configure", "withdraw", "answerApproval", "answerQuestion"].filter((name) => name in session),
    }),
    run: (input: string) => promptAndWait(session, input),
  }

  const server = http.createServer(async (request, response) => {
    let body = ""

    for await (const part of request) body += part
    const { op, args } = JSON.parse(body) as { op: string; args: Array<never> }

    if (op === "dispose") response.on("finish", () => process.exit(0))

    try {
      const method = operations[op] ?? (session as unknown as typeof operations)[op]!.bind(session)
      const result = await method(...args)
      response.end(JSON.stringify({ result: result ?? null }))
    } catch (error) {
      response.end(JSON.stringify({ error: failure(error) }))
    }
  })

  server.listen(config.socket, () => line({ kind: "ready", id: session.id, pid: process.pid }))
}

export const runHost = async (argv: ReadonlyArray<string>, loaders: Loaders) => {
  const [mode, argument] = argv

  if (mode === "idle") return void setInterval(() => {}, 1 << 30)

  if (mode === "load") {
    await loaders[argument as Agent]!()
    fs.writeSync(1, "loaded\n")

    return void setInterval(() => {}, 1 << 30)
  }

  if (mode === "detach") {
    const script = process.versions.bun ? [] : [process.argv[1]!]

    const child = childProcess.spawn(process.execPath, [...script, "oar-host", "run", argument!], {
      detached: true,
      stdio: "ignore",
    })

    child.unref()

    return
  }

  await run(JSON.parse(fs.readFileSync(argument!, "utf8")) as HostConfig, loaders)
}
