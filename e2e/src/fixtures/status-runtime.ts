import childProcess from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import util from "node:util"

import { Plugin, Runtime } from "@vibest/plugin/builtin"
import { Effect, Schema, Stream } from "effect"

const execFile = util.promisify(childProcess.execFile)
const root = process.env.VIBEST_HOME && path.dirname(process.env.VIBEST_HOME)

if (!root?.startsWith("/tmp/vbe-") || process.env.HC_SOCKET !== root + "/hc.sock")
  throw new Error("status fixture requires its isolated E2E core")

const prefix = path.basename(root) + "/"
const Terminal = Schema.Struct({ id: Schema.NonEmptyString.check(Schema.isStartingWith(prefix)) })
const id = (terminal: typeof Terminal.Type) => terminal.id.slice(prefix.length)

const hc = (...argv: Array<string>) =>
  Effect.tryPromise({
    try: async () => (await execFile("hc", argv, { env: process.env, timeout: 30_000 })).stdout,
    catch: (e) => new Runtime.RuntimeError({ code: "failed", message: String(e) }),
  })

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"

const runtime: Omit<Runtime.TypedRuntimeDefinition<typeof Terminal.Type>, "events"> = {
  id: "status-fixture",
  terminal: Terminal,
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
    ).pipe(Effect.map((raw) => ({ id: prefix + JSON.parse(raw).address }))),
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
  read: (terminal, lines) =>
    hc("get", id(terminal)).pipe(
      Effect.flatMap((raw) =>
        hc("read", id(terminal), "--lines", String(Math.max(0, lines - (JSON.parse(raw) as { rows: number }).rows))),
      ),
      Effect.map((text) => (lines > 0 ? text.split("\n").slice(-lines).join("\n") : text)),
    ),
  process: (terminal) =>
    hc("get", id(terminal)).pipe(Effect.map((raw) => ({ running: JSON.parse(raw).state === "live" }))),
  close: (terminal) => hc("kill", id(terminal)).pipe(Effect.asVoid),
}

export default Plugin.define({
  id: runtime.id,
  effect: (ctx) =>
    Effect.gen(function* () {
      const directory = path.join(root, "status-idle")
      let idle = new Set<string>()

      const definition = Runtime.define({
        ...runtime,
        agentStatus: (terminal) => Effect.sync(() => (idle.has(id(terminal)) ? "idle" : "working")),
        events: Stream.tick(100).pipe(
          Stream.mapEffect(() => Effect.promise(() => fs.readdir(directory))),
          Stream.flatMap((names) => {
            const fresh = names.filter((name) => !idle.has(name))
            idle = new Set(names)

            return Stream.fromIterable(fresh)
          }),
          Stream.map((name) => ({ type: "status", terminal: { id: prefix + name }, status: "idle" }) as const),
          Stream.prepend([{ type: "runtime", status: { status: "online" } } as const]),
        ),
      })

      yield* ctx.runtime.transform((editor) => editor.add(definition))
      yield* ctx.session.hook("start.before", (e) => Effect.sync(() => void (e.runtime = runtime.id)))
    }),
})
