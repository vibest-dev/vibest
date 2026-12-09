import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"

import type { Check } from "../check.ts"
import { ask, entryRun, reply, sseHeaders, text, type Message } from "../fake-model.ts"
import { stdioMcpSource } from "../fixtures/stdio-mcp.ts"
import { type HarnessInfo, type HarnessModel, usable, whyNot } from "../harness-info.ts"
import { alive, buildVersion, expect, needs, replyOf, row, Skip, until, type World } from "../world.ts"
import { NEWER_VERSION, releaseBuild, THIS_COMMIT } from "../world/release-build.ts"
import { piEntry, recordingModel, runSub } from "./delivery.ts"
import { piProject } from "./exits.ts"
import { dropHerdrSession } from "./inbox.ts"
import { out, releaseRoutes, serve, sha256, thisInstall, workDir } from "./update.ts"

type Auto = {
  id: string
  name: string
  status: string
  trigger: { type: string; at?: string; every?: string; cron?: string; tz?: string; server?: string; event?: string }
  action: { type: string; prompt?: string; code?: string }
  nextDueAt?: number
  runCount: number
  failures: number
  lastOutcome?: string
  lastOutput?: string
  state?: { id?: string; n?: number }
}

type ExecBody = {
  ok?: boolean
  value?: number | string | { readonly text?: string }
  error?: { kind?: string; message?: string }
  storeWrites?: { set?: { k?: number } }
}

type ExecInput = {
  servers?: ReadonlyArray<string>
  bindings?: { input: unknown }
  limits?: { timeoutMs: number }
}

type ServerInfo = { name: string; type: string; toolCount?: number; command?: ReadonlyArray<string> }

const auto = async (w: World, id: string) =>
  JSON.parse(await w.ok(["api", "automation.get", "--automation-id", id])) as Auto

const created = async (w: World, name: string, trigger: Auto["trigger"], code: string) =>
  JSON.parse(
    await w.ok([
      "api",
      "automation.create",
      "--name",
      name,
      "--data",
      JSON.stringify({ trigger, action: { type: "code", code } }),
    ]),
  ) as Auto

const runCount = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT run_count AS n FROM automation WHERE id = ?", id)?.n

const dead = (pid: number) => {
  try {
    process.kill(pid, 0)

    return false
  } catch {
    return true
  }
}

const executed = async (w: World, code: string, data?: ExecInput) => {
  const ran = await w.vibest(
    ["api", "codemode.execute", "--code", code, ...(data === undefined ? [] : ["--data", JSON.stringify(data)])],
    { timeoutMs: 45_000 },
  )

  let parsed: ExecBody | undefined

  try {
    parsed = JSON.parse(ran.stdout) as ExecBody
  } catch {}

  return { ...ran, text: `${ran.stdout}${ran.stderr}`, parsed }
}

const harnessPlugin = (dir: string) => `import { Plugin } from "@vibest/plugin/effect"
const base = {
  ownSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["ctrl-c"] },
  delivery: "typed",
  ready: "runtime",
  promptArgs: ["--"],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [{ model: "m", default: true }] },
}
export default Plugin.define({
  id: "e2e.old-harness",
  effect: (ctx) =>
    ctx.harness.transform((editor) => {
      editor.add({ ...base, id: "oldie", binary: "old-harness", version: { min: "9.0.0", update: ["old-harness", "update"] } })
      editor.add({ ...base, id: "unread", binary: "unread-harness", integration: ${JSON.stringify(dir)}, version: { min: "1.0.0" } })
    }),
})
`

const kinds = ["server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"]

const grokTree = async (dir: string) => {
  const out = new Map<string, string>()

  const walk = async (at: string) => {
    let names: Array<string>

    try {
      names = await fs.readdir(at)
    } catch {
      return
    }

    for (const name of names) {
      const full = path.join(at, name)
      const rel = path.relative(dir, full)
      const stat = await fs.lstat(full).catch(() => undefined)

      if (stat === undefined) continue

      if (stat.isDirectory()) await walk(full)
      else out.set(rel, `${stat.size}:${stat.mtimeMs}`)
    }
  }

  await walk(dir)

  return out
}

const automation: ReadonlyArray<Check> = [
  {
    id: "AUTO1",
    covers: ["AUTO4", "AUTO7"],
    title:
      "automation.create arms at, every and cron; a missed every fires once after restart; the row survives restart, is absent from the event log, and the CLI pauses, resumes, updates and removes it",
    run: async (w) => {
      await w.ok(["server", "start"])
      await w.ok(["api", "project.open", "--directory", w.repository])
      const ping = await w.api<{ capabilities?: Record<string, boolean> }>("/api/server/ping")
      expect(ping.capabilities?.automation === true, `server.ping capabilities: ${JSON.stringify(ping.capabilities)}`)

      const at = await created(w, "later", { type: "at", at: "in 2 hours" }, "return null")

      const cron = await created(w, "yearly", { type: "cron", cron: "0 0 1 1 *", tz: "UTC" }, "return null")

      const every = await created(w, "often", { type: "every", every: "10 seconds" }, "return null")

      expect(at.trigger.type === "at" && (at.nextDueAt ?? 0) > Date.now(), `at: ${JSON.stringify(at)}`)
      expect(cron.trigger.type === "cron" && Number.isFinite(cron.nextDueAt), `cron: ${JSON.stringify(cron)}`)
      expect(every.trigger.type === "every" && Number.isFinite(every.nextDueAt), `every: ${JSON.stringify(every)}`)

      await w.ok(["api", "automation.pause", "--automation-id", at.id])
      expect((await auto(w, at.id)).status === "paused", "pause")
      await w.ok(["api", "automation.resume", "--automation-id", at.id])
      expect((await auto(w, at.id)).status === "active", "resume")
      await w.ok(["api", "automation.update", "--automation-id", at.id, "--code", "return { state: { n: 1 } }"])
      expect(
        (await auto(w, at.id)).action.code?.includes("n: 1") === true,
        `updated code: ${JSON.stringify(await auto(w, at.id))}`,
      )

      const logged = row<{ n: number }>(w, "SELECT count(*) AS n FROM event WHERE type LIKE 'automation%'")?.n ?? 0
      expect(logged === 0, `automation rows in the event log: ${logged}`)
      expect(runCount(w, cron.id) === 0, "cron row missing before restart")

      await w.stopServer()
      await Bun.sleep(25000)
      await w.ok(["server", "start"])
      const phase = every.nextDueAt
      await until("the missed every to run once", async () => (runCount(w, every.id) ?? 0) >= 1, 15_000)
      const caught = await auto(w, every.id)
      expect(caught.runCount === 1, `missed every runs: ${caught.runCount}`)
      expect(
        phase !== undefined &&
          caught.nextDueAt !== undefined &&
          caught.nextDueAt > phase &&
          (caught.nextDueAt - phase) % 10_000 === 0,
        `every phase: ${phase} -> ${caught.nextDueAt}`,
      )
      expect(runCount(w, cron.id) === 0, "restart dropped the cron automation")

      for (const id of [at.id, every.id, cron.id]) await w.ok(["api", "automation.remove", "--automation-id", id])
      expect(runCount(w, cron.id) === undefined, "remove left the cron row")
    },
  },
  {
    id: "AUTO2",
    covers: ["AUTO6"],
    title:
      "a code automation that returns nothing spends no session; a bad return pauses at once; a thrown error pauses after three runs",
    run: async (w) => {
      await w.ok(["server", "start"])
      await w.ok(["api", "project.open", "--directory", w.repository])
      const quiet = await created(w, "quiet", { type: "every", every: "1 hour" }, "return null")
      await w.ok(["api", "automation.runNow", "--automation-id", quiet.id])
      const after = await auto(w, quiet.id)
      expect(
        after.status === "active" && after.runCount === 1 && after.lastOutcome !== "failed",
        `return null: ${JSON.stringify(after)}`,
      )

      const denied = await w.vibest([
        "api",
        "automation.create",
        "--name",
        "denied",
        "--data",
        JSON.stringify({
          trigger: { type: "every", every: "1 hour" },
          action: { type: "code", code: "return await tools.vibest.automation_remove({})" },
        }),
      ])

      expect(denied.code !== 0, `forbidden tool was created: ${denied.stdout}${denied.stderr}`)

      const bad = await created(w, "bad", { type: "every", every: "1 hour" }, "return { nope: true }")

      await w.ok(["api", "automation.runNow", "--automation-id", bad.id])
      const paused = await auto(w, bad.id)
      expect(
        paused.status === "paused" && paused.lastOutput?.includes("Paused:") === true,
        `bad return: ${JSON.stringify(paused)}`,
      )

      const failing = await created(w, "failing", { type: "every", every: "1 hour" }, "throw new Error('boom')")

      for (let n = 1; n <= 2; n++) {
        await w.ok(["api", "automation.runNow", "--automation-id", failing.id])
        const mid = await auto(w, failing.id)
        expect(mid.status === "active" && mid.failures === n, `after ${n} failures: ${JSON.stringify(mid)}`)
      }

      await w.ok(["api", "automation.runNow", "--automation-id", failing.id])
      const stopped = await auto(w, failing.id)
      expect(
        stopped.status === "paused" &&
          stopped.failures === 3 &&
          stopped.lastOutput?.includes("Paused after 3 failed runs") === true,
        `third failure: ${JSON.stringify(stopped)}`,
      )
    },
  },
  {
    id: "AUTO3",
    title:
      "a prompt automation delivers to its session under aut:<id>:<run>, and a second run while that send is pending is skipped",
    run: async (w) => {
      needs("pi", "herdr")
      let release = () => {}
      let held = false

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (req) => {
          const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
          const entryAnswer = entryRun(messages)

          if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
          const last = text(messages.at(-1))

          if (last.includes("done-hold") && !held) {
            held = true
            await new Promise<void>((resolve) => {
              release = resolve
            })
          }

          return new Response(reply("ok"), { headers: sseHeaders })
        },
      })

      let session = ""

      try {
        const m = await piEntry(w, "auto3", `http://127.0.0.1:${server.port}/v1`)
        session = m.session
        const entryId = (await w.entryOf(m.repo))!
        await w.ok(["send", entryId, "--", ask("hold")], { cwd: m.repo })
        await until("the entry session is busy", () => held, 60_000)

        const prompt = JSON.parse(
          await w.ok(
            [
              "api",
              "automation.create",
              "--name",
              "ping",
              "--data",
              JSON.stringify({
                trigger: { type: "every", every: "1 second" },
                action: { type: "prompt", prompt: "auto-three", to: { sessionId: entryId } },
              }),
            ],
            {
              cwd: m.repo,
            },
          ),
        ) as Auto

        const pendingRow = () =>
          row<{ request: string | null }>(
            w,
            "SELECT request_id AS request FROM inbox WHERE recipient_session_id = ? AND status = 'pending' AND instr(content, 'auto-three') > 0",
            entryId,
          )

        await until("the automation send is pending", async () => pendingRow() !== undefined, 20_000)
        expect(pendingRow()?.request === `aut:${prompt.id}:1`, `request id: ${JSON.stringify(pendingRow())}`)
        await until(
          "the next tick skips the unread send",
          async () => (await auto(w, prompt.id)).lastOutcome === "skipped",
          15_000,
        )
        const skipped = await auto(w, prompt.id)

        const pending = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND status = 'pending' AND instr(content, 'auto-three') > 0",
          entryId,
        )?.n

        expect(skipped.runCount === 1 && pending === 1, `skipped: ${JSON.stringify(skipped)} pending ${pending}`)
      } finally {
        release()
        server.stop(true)
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "AUTO5",
    covers: ["MCP8"],
    title:
      "an event automation stores the push cursor, runs a code gate once for one event id, and pauses when the server cannot replay",
    run: async (w) => {
      const script = path.join(w.root, "event-mcp.mjs")
      const pidfile = path.join(w.root, "event.pid")
      const truncated = path.join(w.root, "event-trunc.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok(["server", "start"])
      await w.ok(["api", "project.open", "--directory", w.repository])
      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "events",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, pidfile] }),
      ])
      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "gap",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, truncated, "truncate"] }),
      ])
      const listed = await w.ok(["api", "mcp.events", "--server", "events"])
      expect(listed.includes("issue.created"), `mcp.events: ${listed}`)

      const watch = await created(
        w,
        "watch",
        { type: "event", server: "events", event: "issue.created" },
        "return { state: { id: event.id } }",
      )

      await until(
        "the duplicate event's cursor to land",
        async () => {
          const raw = row<{ raw: string | null }>(
            w,
            "SELECT event_position AS raw FROM automation WHERE id = ?",
            watch.id,
          )?.raw

          return raw?.includes("cur-3") === true
        },
        30_000,
      )
      const seen = await auto(w, watch.id)
      expect(
        seen.runCount === 1 && seen.status === "active" && seen.state?.id === "e-1",
        `event run: ${JSON.stringify(seen)}`,
      )

      const broken = await created(w, "broken", { type: "event", server: "gap", event: "issue.created" }, "return null")

      await until(
        "the truncated stream pauses the automation",
        async () => (await auto(w, broken.id)).status === "paused",
        30_000,
      )
      const pause = await auto(w, broken.id)
      expect(pause.lastOutput?.includes("could not replay") === true, `truncated stream: ${JSON.stringify(pause)}`)
    },
  },
]

const codemode: ReadonlyArray<Check> = [
  {
    id: "CM1",
    covers: ["CM2", "CM4", "CM5", "CM6"],
    title:
      "codemode.execute from the binary confines the script, calls a tool only when the script does, rolls back store on failure, and leaves no wasm asset",
    run: async (w) => {
      await w.ok(["server", "start"])
      const ping = await w.api<{ capabilities?: Record<string, boolean> }>("/api/server/ping")
      expect(ping.capabilities?.codemode === true, `codemode capability: ${JSON.stringify(ping.capabilities)}`)
      const declarations = JSON.stringify(await w.api("/api/codemode/declarations"))
      expect(declarations.includes("function"), `declarations: ${declarations.slice(0, 300)}`)

      const sum = await executed(w, "return 2 + 2")
      expect(sum.parsed?.ok === true && sum.parsed.value === 4, `return 2+2: ${sum.text}`)
      const confined = await executed(w, "return process.env")
      expect(
        confined.parsed?.ok === false && confined.parsed.error?.kind === "ScriptError",
        `process.env: ${confined.text}`,
      )
      const evaluated = await executed(w, 'return eval("1")')
      expect(
        evaluated.parsed?.ok === false && evaluated.parsed.error?.kind === "ScriptError",
        `eval: ${evaluated.text}`,
      )
      const syntax = await executed(w, "return {")
      expect(syntax.parsed?.ok === false && syntax.parsed.error?.kind === "ParseError", `parse: ${syntax.text}`)
      const timed = await executed(w, "while (true) {}", { limits: { timeoutMs: 1000 } })
      expect(timed.parsed?.ok === false && timed.parsed.error?.kind === "Timeout", `while true: ${timed.text}`)

      const script = path.join(w.root, "echo-stdio.mjs")
      const pidfile = path.join(w.root, "echo.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "box",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, pidfile] }),
      ])
      const quiet = await executed(w, "return 1")
      expect(quiet.parsed?.ok === true && quiet.parsed.value === 1, `no tool call: ${quiet.text}`)
      expect(!(await fs.stat(pidfile).catch(() => undefined)), "a tool server started before any call")
      const called = await executed(w, 'return await tools.box.echo({ text: "hi" })')
      expect(called.text.includes("hi"), `tool call: ${called.text}`)

      const stored = await executed(w, 'store("k", 1); return load("k")')
      expect(
        stored.parsed?.ok === true && stored.parsed.value === 1 && stored.parsed.storeWrites?.set?.k === 1,
        `store: ${stored.text}`,
      )
      const rolled = await executed(w, 'store("k", 1); throw new Error("nope")')
      expect(
        rolled.parsed?.ok === false &&
          rolled.parsed.error?.kind === "ScriptError" &&
          rolled.parsed.storeWrites === undefined,
        `rollback: ${rolled.text}`,
      )

      const file = path.join(w.root, "seven.js")
      await fs.writeFile(file, "return 7\n")
      const fromFile = await w.vibest(["api", "codemode.execute", "--code", `@${file}`])
      expect(
        fromFile.code === 0 && fromFile.stdout.includes('"value":7'),
        `codemode.execute --code @file: ${fromFile.stdout}${fromFile.stderr}`,
      )
      const fromInput = await executed(w, "return input.n", { bindings: { input: { n: 3 } } })
      expect(
        fromInput.parsed?.ok === true && fromInput.parsed.value === 3,
        `codemode.execute bindings.input: ${fromInput.text}`,
      )
      const listedTypes = await w.ok(["api", "codemode.declarations"])
      expect(listedTypes.includes("harness_list"), `codemode.declarations: ${listedTypes.slice(0, 300)}`)
      const own = await executed(w, "return (await tools.vibest.harness_list()).data.length")
      expect(own.parsed?.ok === true && Number(own.parsed?.value) > 0, `tools.vibest: ${own.text}`)
      const onlyBox = await executed(w, 'return await tools.box.echo({ text: "hi" })', { servers: ["box"] })
      expect(
        onlyBox.parsed?.ok === true && (onlyBox.parsed.value as { text?: string } | undefined)?.text === "hi",
        `json unwrap: ${onlyBox.text}`,
      )

      const wasm: Array<string> = []

      const walk = async (dir: string) => {
        for (const name of await fs.readdir(dir).catch(() => [])) {
          const full = path.join(dir, name)
          const stat = await fs.lstat(full).catch(() => undefined)

          if (stat?.isDirectory()) await walk(full)
          else if (name.endsWith(".wasm")) wasm.push(full)
        }
      }

      await walk(w.vibestHome)
      expect(wasm.length === 0, `wasm assets: ${wasm.join(", ")}`)
    },
  },
  {
    id: "CM3",
    title: "a code execution that times out stops its in-flight tool call",
    run: async (w) => {
      const script = path.join(w.root, "hang-mcp.mjs")
      const pidfile = path.join(w.root, "hang.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok(["server", "start"])
      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "hang",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, pidfile], idleTimeoutMs: 0 }),
      ])
      const started = Date.now()
      const ran = await executed(w, "return await tools.hang.sleep({})", { limits: { timeoutMs: 2000 } })
      expect(Date.now() - started < 20_000, `sleep tool took ${Date.now() - started}ms: ${ran.text}`)
      expect(ran.parsed?.ok !== true, `sleep tool finished: ${ran.text}`)
      await until(
        "the tool process to exit",
        async () => {
          const text = await fs.readFile(pidfile, "utf8").catch(() => "")
          const pid = Number(text)

          return Number.isInteger(pid) && pid > 0 && dead(pid)
        },
        15_000,
      )
    },
  },
]

const harness: ReadonlyArray<Check> = [
  {
    id: "H15",
    title:
      "a harness whose binary reports a version below its minimum is unavailable and does not start; an unreadable version does not block",
    run: async (w) => {
      const bin = path.join(w.root, "bin")
      await fs.mkdir(path.join(w.vibestHome, "plugins"), { recursive: true })
      await fs.mkdir(bin, { recursive: true })
      await fs.writeFile(path.join(bin, "old-harness"), "#!/bin/sh\necho 'old-harness 0.1.0'\n", { mode: 0o755 })
      await fs.writeFile(path.join(bin, "unread-harness"), "#!/bin/sh\necho 'not a version'\n", { mode: 0o755 })
      await fs.writeFile(path.join(w.vibestHome, "plugins", "old-harness.ts"), harnessPlugin(bin))
      const pathEnv = `${bin}:${w.env().PATH}`
      await w.ok(["server", "start"], { env: { PATH: pathEnv } })

      const { data: listed } = await w.json<{ data: Array<HarnessInfo> }>(["api", "harness.list"], {
        timeoutMs: 60_000,
      })

      const oldie = listed.find((h) => h.id === "oldie")
      const unread = listed.find((h) => h.id === "unread")
      const tooOld = whyNot(oldie)
      expect(
        oldie?.status.type === "outdated" &&
          tooOld?.includes("too old") === true &&
          tooOld.includes("9.0.0") &&
          tooOld.includes("old-harness update") &&
          oldie.version === "0.1.0" &&
          oldie.minVersion === "9.0.0",
        `oldie: ${JSON.stringify(oldie)}`,
      )
      expect(
        unread !== undefined && usable(unread) && unread.version === undefined && unread.minVersion === "1.0.0",
        `unread: ${JSON.stringify(unread)}`,
      )
      const doctor = await w.ok(["doctor"], { timeoutMs: 120_000 })
      expect(doctor.includes("oldie") && doctor.includes("too old"), `doctor: ${doctor}`)
      needs("pi", "herdr")
      await w.entry({ processEnv: { PATH: pathEnv } })
      const entryId = (await w.entryOf(w.repository))!
      const projectId = row<{ id: string }>(w, "SELECT project_id AS id FROM session WHERE id = ?", entryId)?.id
      const before = row<{ n: number }>(w, "SELECT count(*) AS n FROM session")?.n ?? 0

      const ran = await w.vibest(["run", "oldie", "--", "nope"], {
        env: { PATH: pathEnv, VIBEST_SESSION_ID: entryId, VIBEST_PROJECT_ID: projectId },
      })

      const after = row<{ n: number }>(w, "SELECT count(*) AS n FROM session")?.n ?? 0
      expect(
        ran.code !== 0 && `${ran.stdout}${ran.stderr}`.includes("too old") && after === before,
        `run oldie (${after - before} sessions): ${ran.stdout}${ran.stderr}`,
      )
    },
  },
  {
    id: "H16",
    title: "grok is listed with models from grok models, and the subscription list has no grok row",
    run: async (w) => {
      if (!Bun.which("grok", { PATH: w.env().PATH ?? "" })) throw new Skip("grok is not on PATH")
      await w.ok(["server", "start"])

      const { data: listed } = await w.json<{ data: Array<HarnessInfo> }>(["api", "harness.list"], {
        timeoutMs: 120_000,
      })

      const grok = listed.find((h) => h.id === "grok")
      expect(grok?.binary === "grok" && usable(grok), `harness.list: ${JSON.stringify(grok)}`)

      const { data: models } = await w.json<{ data: Array<HarnessModel> }>(
        ["api", "harness.models", "--harness", "grok"],
        {
          timeoutMs: 120_000,
        },
      )

      expect(
        models.some((m) => m.id !== ""),
        `grok models: ${JSON.stringify(models).slice(0, 400)}`,
      )
      const { data: rows } = await w.api<{ data: Array<{ harness?: string }> }>("/api/subscription")
      expect(!rows.some((r) => r.harness === "grok"), `subscriptions: ${JSON.stringify(rows)}`)
    },
  },
  {
    id: "H17",
    covers: ["I16"],
    tier: "agent",
    title:
      "grok starts with --no-leader, --trust and vibest's plugin dir, and the only write under ~/.grok is trusted_folders.toml",
    run: async (w) => {
      needs("grok", "herdr")
      const home = path.join(os.homedir(), ".grok")
      const before = await grokTree(home)

      const ran = JSON.parse(await w.ok(["run", "grok", "--", "Reply with PINEAPPLE."], { timeoutMs: 180_000 })) as {
        sessionId: string
      }

      const pid = row<{ pid: number | null }>(w, "SELECT pid FROM session WHERE id = ?", ran.sessionId)?.pid
      expect(pid !== undefined && pid !== null, `no pid for ${ran.sessionId}`)
      const args = await w.run(w.root, ["ps", "-p", String(pid), "-o", "command="])
      expect(
        args.stdout.includes("--no-leader") && args.stdout.includes("--trust") && args.stdout.includes("--plugin-dir"),
        `grok argv: ${args.stdout}`,
      )
      const after = await grokTree(home)
      const changed: Array<string> = []

      for (const [file, mark] of after) if (before.get(file) !== mark) changed.push(file)
      const removed = [...before.keys()].filter((file) => !after.has(file))
      expect(
        removed.length === 0 &&
          changed.every((file) => file === "trusted_folders.toml" || file.endsWith("/trusted_folders.toml")),
        `~/.grok writes: ${changed.join(", ") || "(none)"} removed ${removed.join(", ")}`,
      )
      await w.vibest(["stop", ran.sessionId]).catch(() => undefined)
    },
  },
]

const machines: ReadonlyArray<Check> = [
  {
    id: "M15",
    title: "vibest status and server.ping report the machine kind from the environment, and it is not stored",
    run: async (w) => {
      const kindOf = async () => {
        const status = await w.json<{ server: { machineKind?: string } }>(["status"])
        const ping = await w.api<{ machineKind?: string }>("/api/server/ping")

        return { status: status.server.machineKind, ping: ping.machineKind }
      }

      await w.ok(["server", "start"], { env: { VIBEST_MACHINE_KIND: "mac-studio" } })
      expect(
        JSON.stringify(await kindOf()) === JSON.stringify({ status: "mac-studio", ping: "mac-studio" }),
        `override: ${JSON.stringify(await kindOf())}`,
      )

      const stored = row<{ n: number }>(
        w,
        "SELECT count(*) AS n FROM sqlite_master WHERE sql LIKE '%machine_kind%' OR sql LIKE '%machineKind%'",
      )?.n

      expect(stored === 0, "machine kind is a database column")
      await w.stopServer()
      await w.ok(["server", "start"], { env: { VIBEST_MACHINE_KIND: "laptop" } })
      expect((await kindOf()).status === "laptop", `kind survived restart: ${JSON.stringify(await kindOf())}`)
      await w.stopServer()
      await w.ok(["server", "start"], { env: { VIBEST_MACHINE_KIND: "not-a-kind" } })
      const detected = (await kindOf()).status
      expect(
        detected !== undefined && detected !== "not-a-kind" && kinds.includes(detected),
        `invalid override: ${detected}`,
      )
    },
  },
]

const update: ReadonlyArray<Check> = [
  {
    id: "U3",
    title: "when vibestd refuses to stop, vibest update leaves that vibestd serving and starts no new one",
    run: async (w) => {
      const root = await workDir(w, "u3-install")
      const install = await thisInstall(w, root)
      const archive = `vibest-${detectPlatformTarget()}.tar.gz`
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const release = serve(releaseRoutes(NEWER_VERSION, newer, await sha256(newer)))

      try {
        const bin = path.join(w.root, "bin")
        await fs.mkdir(bin, { recursive: true })
        await fs.mkdir(path.join(w.vibestHome, "plugins"), { recursive: true })
        await fs.writeFile(
          path.join(bin, "sleeper"),
          `#!/bin/sh\necho $$ > '${path.join(w.root, "sleeper.pid")}'\nexec sleep 120\n`,
          { mode: 0o755 },
        )
        await fs.writeFile(
          path.join(w.vibestHome, "plugins", "sleeper.ts"),
          `import { Plugin } from "@vibest/plugin/effect"
export default Plugin.define({
  id: "e2e.sleeper",
  effect: (ctx) =>
    ctx.harness.transform((editor) => {
      editor.add({
        id: "sleeper",
        binary: "sleeper",
        integration: ${JSON.stringify(bin)},
        ownSessionId: false,
        systemPromptInPrompt: false,
        interrupt: { keys: ["ctrl-c"] },
        delivery: "typed",
        ready: "runtime",
        promptArgs: ["--"],
        launchArgs: () => [],
        models: { args: () => [], answer: () => [{ model: "m", default: true }] },
      })
    }),
})
`,
        )
        const pathEnv = `${bin}:${w.env().PATH}`
        const started = await install.vibest(["server", "start"], { PATH: pathEnv })
        expect(started.code === 0, `server start: ${out(started)}`)
        const before = await w.serverPid()
        needs("pi", "herdr")
        await w.entry({ processEnv: { PATH: pathEnv } })
        const entryId = (await w.entryOf(w.repository))!
        const projectId = row<{ id: string }>(w, "SELECT project_id AS id FROM session WHERE id = ?", entryId)?.id

        const running = w.vibest(["run", "sleeper", "--", "hold"], {
          env: { PATH: pathEnv, VIBEST_SESSION_ID: entryId, VIBEST_PROJECT_ID: projectId },
          timeoutMs: 180_000,
        })

        await until(
          "the sleeper run is in flight",
          async () => {
            const pid = Number(await fs.readFile(path.join(w.root, "sleeper.pid"), "utf8").catch(() => ""))

            return Number.isInteger(pid) && pid > 0 && !dead(pid)
          },
          60_000,
        )
        const updated = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url }, 180_000)
        const said = out(updated)
        expect(
          updated.code !== 0 && said.includes("refused to stop") && said.includes("session.run"),
          `update exited ${updated.code}: ${said}`,
        )
        const after = await w.serverPid()
        expect(after === before && before !== undefined && alive(before), `vibestd ${before} -> ${after}: ${said}`)
        const status = await install.vibest(["status"], {})
        const body = JSON.parse(status.stdout) as { server: { version?: string; command?: Array<string> } }
        expect(
          body.server.version === buildVersion && body.server.command?.[0]?.includes(buildVersion) === true,
          `status: ${out(status)}`,
        )
        void running.catch(() => undefined)
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
]

const delivery: ReadonlyArray<Check> = [
  {
    id: "S39",
    title: "two sends from one session that are waiting together reach the entry session as one message",
    run: async (w) => {
      needs("pi", "herdr")
      let release = () => {}
      let held = false
      const prompts: Array<string> = []

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (req) => {
          const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
          const entryAnswer = entryRun(messages)

          if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
          const last = text(messages.at(-1))
          prompts.push(last)

          if (last.includes("done-hold") && !held) {
            held = true
            await new Promise<void>((resolve) => {
              release = resolve
            })
          }

          return new Response(reply("ok"), { headers: sseHeaders })
        },
      })

      const subModel = recordingModel(() => reply("done-sub\nstatus: completed"))
      let session = ""

      try {
        const m = await piEntry(w, "s39", `http://127.0.0.1:${server.port}/v1`)
        session = m.session
        const entryId = (await w.entryOf(m.repo))!
        const sub = await runSub(w, m.repo, session, subModel.url, "s39-sub", "finish")
        await until("the subagent finished", async () => (await replyOf(w, sub, m.repo)).includes("done-sub"), 90_000)
        await w.ok(["send", entryId, "--", ask("hold")], { cwd: m.repo })
        await until("the entry session is busy", () => held, 60_000)
        const projectId = row<{ id: string }>(w, "SELECT project_id AS id FROM session WHERE id = ?", sub)?.id
        expect(projectId !== undefined, "the subagent has no project")
        const env = { VIBEST_SESSION_ID: sub, VIBEST_PROJECT_ID: projectId! }

        for (const text of ["alpha-from-sub", "beta-from-sub"])
          await w.ok(["send", entryId, "--", text], { cwd: m.repo, env })

        const pending = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND sender_session_id = ? AND status = 'pending'",
          entryId,
          sub,
        )?.n

        expect(pending === 2, `pending sends: ${pending}`)
        release()
        await until(
          "both sends in one entry prompt",
          () => prompts.some((prompt) => prompt.includes("alpha-from-sub") && prompt.includes("beta-from-sub")),
          60_000,
        )

        const separate = prompts.filter(
          (prompt) => prompt.includes("alpha-from-sub") || prompt.includes("beta-from-sub"),
        )

        expect(separate.length === 1, `the sends arrived in ${separate.length} prompts`)
      } finally {
        release()
        server.stop(true)
        subModel.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
]

const exits: ReadonlyArray<Check> = [
  {
    id: "S13",
    title: "a subagent's status change reaches vibest list without a multi-second wait",
    run: async (w) => {
      const p = await piProject(w, "s13")

      try {
        const sub = await p.runSub("status")
        await until("the subagent is held", () => p.model.held() > 0, 60_000)

        const statusOf = async () =>
          (await w.json<{ data: Array<{ sessionId: string; status: string }> }>(["list"], { cwd: p.repo })).data.find(
            (s) => s.sessionId === sub,
          )?.status

        const before = await statusOf()
        expect(before === "working" || before === "blocked", `status while the model is held: ${before}`)
        p.model.release()
        await until("the session is idle", async () => (await statusOf()) === "idle", 3_000)
      } finally {
        await p.close()
      }
    },
  },
]

const mcp: ReadonlyArray<Check> = [
  {
    id: "MCP1",
    covers: ["MCP2", "MCP3", "MCP6"],
    title:
      "mcp.add, mcp.list, mcp.tools, mcp.call, mcp.search and mcp.remove drive a stdio server; one pool serves both calls; idle 0 drops it; its cwd cache is not the unfixed one",
    run: async (w) => {
      const script = path.join(w.root, "stdio-mcp.mjs")
      const pooled = path.join(w.root, "pooled.pid")
      const evicted = path.join(w.root, "evicted.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok(["server", "start"])
      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "demo",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, pooled], cwd: w.repository }),
      ])
      const { data: list } = JSON.parse(await w.ok(["api", "mcp.list"])) as { data: Array<ServerInfo> }
      const demo = list.find((s) => s.name === "demo")
      expect(demo?.type === "local", `mcp.list: ${JSON.stringify(list)}`)
      const tools = await w.ok(["api", "mcp.tools", "--server", "demo"])
      expect(tools.includes("pid"), `mcp.tools demo: ${tools}`)
      const first = await w.ok(["api", "mcp.call", "--server", "demo", "--tool", "pid"])
      const second = await w.ok(["api", "mcp.call", "--server", "demo", "--tool", "pid"])
      const pid = Number(await fs.readFile(pooled, "utf8"))
      expect(first.includes(String(pid)) && second.includes(String(pid)), `calls: ${first} ${second}`)
      const found = await w.ok(["api", "mcp.search", "--q", "pid"])
      expect(found.includes("pid") && found.includes("demo"), `search: ${found}`)

      const cache = await fs
        .readFile(path.join(w.vibestHome, "cache", "mcp-metadata-cache.json"), "utf8")
        .catch(() => "")

      expect(cache.includes("demo"), `cwd server not cached: ${cache.slice(0, 200)}`)
      await w.ok(["api", "mcp.remove", "--server", "demo"])
      const { data: left } = JSON.parse(await w.ok(["api", "mcp.list"])) as { data: Array<ServerInfo> }
      expect(!left.some((s) => s.name === "demo"), `removed server still listed: ${JSON.stringify(left)}`)
      const gone = await w.vibest(["api", "mcp.call", "--server", "demo", "--tool", "pid"])
      expect(gone.code !== 0, `call after remove: ${gone.stdout}`)

      await w.ok([
        "api",
        "mcp.add",
        "--server",
        "brief",
        "--data",
        JSON.stringify({ type: "local", command: [process.execPath, script, evicted], idleTimeoutMs: 0 }),
      ])
      await w.ok(["api", "mcp.call", "--server", "brief", "--tool", "pid"])
      const brief = Number(await fs.readFile(evicted, "utf8"))
      await until("the idle-0 server to exit", () => dead(brief), 15_000)

      const memory = await fs
        .readFile(path.join(w.vibestHome, "cache", "mcp-metadata-cache.json"), "utf8")
        .catch(() => "")

      expect(!memory.includes("brief"), `unfixed server was written to the cache: ${memory.slice(0, 300)}`)

      const token = "vbe-bearer-token-not-on-disk"

      const remote = await w.vibest([
        "api",
        "mcp.add",
        "--server",
        "sealed",
        "--data",
        JSON.stringify({ type: "remote", url: "http://127.0.0.1:9/mcp", bearerToken: token }),
      ])

      expect(remote.code === 0, `mcp.add bearer: ${remote.stdout}${remote.stderr}`)

      const disk = await fs
        .readFile(path.join(w.vibestHome, "cache", "mcp-metadata-cache.json"), "utf8")
        .catch(() => "")

      expect(!disk.includes(token), "the bearer token was written into the metadata cache")
      await w.stopServer()
      await until("vibestd stopping to kill the stdio server", () => dead(pid), 15_000)
    },
  },
]

export default { automation, codemode: [...codemode, ...mcp], harness, machines, update, delivery, exits }
