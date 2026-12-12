import childProcess from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import util from "node:util"

import { Plugin, Runtime } from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"

const execFile = util.promisify(childProcess.execFile)
const root = process.env.VIBEST_HOME && path.dirname(process.env.VIBEST_HOME)

if (!root?.startsWith("/tmp/vbe-") || process.env.HC_SOCKET !== root + "/hc.sock")
  throw new Error("status fixture requires its isolated E2E core")

const prefix = root.split("/").at(-1)!
const id = (terminal: Runtime.Terminal) => terminal.id.slice(prefix.length + 1)

const hc = (...argv: Array<string>) =>
  Effect.tryPromise({
    try: async () => (await execFile("hc", argv, { env: process.env, timeout: 30_000 })).stdout,
    catch: (e) => new Runtime.RuntimeError({ code: "failed", message: String(e) }),
  })

const states = path.join(root, "status-state")

const reported = (name: string) =>
  fs.readFile(path.join(states, name), "utf8").then(
    (text) => text.trim() as Runtime.AgentStatus,
    () => "unknown" as const,
  )

async function* changes() {
  const seen = new Map<string, number>()

  while (true) {
    for (const name of await fs.readdir(states).catch(() => [])) {
      const at = (await fs.stat(path.join(states, name)).catch(() => undefined))?.mtimeMs

      if (at === undefined || seen.get(name) === at) continue
      seen.set(name, at)
      yield { type: "state" as const, terminal: { id: prefix + "/" + name }, state: await reported(name) }
    }

    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"

const runtime: Runtime.RuntimeDefinition = {
  id: "status-fixture",
  status: () => Effect.succeed({ status: "online" }),
  open: (input) =>
    hc(
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--cwd",
      input.cwd,
      "--",
      "env",
      ...Object.entries(input.launch.env).map(([k, v]) => k + "=" + v),
      "python3",
      "-I",
      path.join(root, "status-pty.py"),
      path.join(root, "status-output", crypto.randomUUID()),
      ...input.launch.argv,
    ).pipe(Effect.map((raw) => ({ id: prefix + "/" + JSON.parse(raw).address }))),
  send: (terminal, input) =>
    hc(
      ...(input.text !== undefined
        ? ["send", id(terminal), input.text]
        : ["keys", id(terminal), ...(input.keys ?? [])]),
    ).pipe(Effect.asVoid),
  run: (terminal, launch) =>
    hc(
      "send",
      id(terminal),
      ["env", ...Object.entries(launch.env).map(([k, v]) => k + "=" + v), ...launch.argv].map(quote).join(" "),
    ).pipe(Effect.asVoid),
  read: (terminal, lines) => hc("read", id(terminal), "--lines", String(lines)),
  process: (terminal) =>
    hc("get", id(terminal)).pipe(Effect.map((raw) => ({ running: JSON.parse(raw).state === "live" }))),
  close: (terminal) => hc("kill", id(terminal)).pipe(Effect.asVoid),
  state: (terminal) => Effect.promise(() => reported(id(terminal))),
  events: Stream.suspend(() => Stream.fromAsyncIterable(changes(), (e) => e)).pipe(Stream.orDie),
}

export default Plugin.define({
  id: "status-fixture",
  effect: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.runtime.transform((editor) => editor.add(runtime))
      yield* ctx.session.hook("start.before", (e) => Effect.sync(() => void (e.runtime = runtime.id)))
    }),
})
