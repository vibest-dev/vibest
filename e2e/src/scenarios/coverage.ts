import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"

import type { Check } from "../check.ts"
import { ask, entryRun, reply, sseHeaders, text, type Message } from "../fake-model.ts"
import { stdioMcpSource } from "../fixtures/stdio-mcp.ts"
import { alive, buildVersion, checkout, expect, needs, replyOf, row, Skip, until, type World } from "../world.ts"
import { NEWER_VERSION, releaseBuild, THIS_COMMIT } from "../world/release-build.ts"
import { piEntry, recordingModel, runSub } from "./delivery.ts"
import { piProject } from "./exits.ts"
import { dropHerdrSession } from "./inbox.ts"
import { out, releaseRoutes, serve, sha256, thisInstall, workDir } from "./update.ts"

type Auto = {
  id: string
  name: string
  status: string
  trigger: { type: string; at?: string; every?: string; cron?: string }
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
  value?: number | string
  error?: { kind?: string; message?: string }
  storeWrites?: { set?: { k?: number } }
}

type ServerInfo = { name: string; type: string; toolCount?: number; command?: ReadonlyArray<string> }

const auto = async (w: World, id: string) => JSON.parse(await w.ok(["automation", "get", id])) as Auto

const created = async (w: World, args: ReadonlyArray<string>) =>
  JSON.parse(await w.ok(["automation", "create", ...args])) as Auto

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

const executed = async (w: World, code: string, args: ReadonlyArray<string> = []) => {
  const ran = await w.vibest(["mcp", "exec", ...args, code], { timeoutMs: 45_000 })
  let parsed: ExecBody | undefined

  try {
    parsed = JSON.parse(ran.stdout) as ExecBody
  } catch {}

  return { ...ran, text: `${ran.stdout}${ran.stderr}`, parsed }
}

const harnessPlugin = (bin: string) => `import { Plugin } from "@vibest/plugin/effect"
const base = {
  ownSessionId: false,
  systemPromptInPrompt: false,
  interruptKey: "ctrl-c",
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
      editor.add({ ...base, id: "oldie", binary: ${JSON.stringify(bin)}, version: { min: "9.0.0", update: ["old-harness", "update"] } })
      editor.add({ ...base, id: "unread", binary: "unread-harness", version: { min: "1.0.0" } })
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
      "automation create arms at, every and cron; a missed every fires once after restart; the row survives restart, is absent from the event ledger, and the CLI pauses, resumes, updates and removes it",
    run: async (w) => {
      await w.ok(["server", "start"])
      const ping = await w.api<{ capabilities?: Record<string, boolean> }>("/api/daemon/ping")
      expect(ping.capabilities?.automation === true, `daemon ping capabilities: ${JSON.stringify(ping.capabilities)}`)

      const at = await created(w, ["later", "--at", "in 2 hours", "--code", "return null"])
      const cron = await created(w, ["yearly", "--cron", "0 0 1 1 *", "--tz", "UTC", "--code", "return null"])
      const every = await created(w, ["often", "--every", "10 seconds", "--code", "return null"])
      expect(at.trigger.type === "at" && (at.nextDueAt ?? 0) > Date.now(), `at: ${JSON.stringify(at)}`)
      expect(cron.trigger.type === "cron" && Number.isFinite(cron.nextDueAt), `cron: ${JSON.stringify(cron)}`)
      expect(every.trigger.type === "every" && Number.isFinite(every.nextDueAt), `every: ${JSON.stringify(every)}`)

      await w.ok(["automation", "pause", at.id])
      expect((await auto(w, at.id)).status === "paused", "pause")
      await w.ok(["automation", "resume", at.id])
      expect((await auto(w, at.id)).status === "active", "resume")
      await w.ok(["automation", "update", at.id, "--code", "return { state: { n: 1 } }"])
      expect(
        (await auto(w, at.id)).action.code?.includes("n: 1") === true,
        `updated code: ${JSON.stringify(await auto(w, at.id))}`,
      )

      const ledger = row<{ n: number }>(w, "SELECT count(*) AS n FROM event WHERE type LIKE 'automation%'")?.n ?? 0
      expect(ledger === 0, `automation rows in the event ledger: ${ledger}`)
      expect(runCount(w, cron.id) === 0, "cron row missing before restart")

      await w.stopServer()
      await Bun.sleep(25000)
      await w.ok(["server", "start"])
      await until("the missed every to run once", async () => (runCount(w, every.id) ?? 0) >= 1, 15_000)
      expect(runCount(w, every.id) === 1, `missed every runs: ${runCount(w, every.id)}`)
      expect(runCount(w, cron.id) === 0, "restart dropped the cron automation")

      await w.ok(["automation", "remove", at.id])
      await w.ok(["automation", "rm", every.id])
      await w.ok(["automation", "remove", cron.id])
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
      const quiet = await created(w, ["quiet", "--every", "1 hour", "--code", "return null"])
      await w.ok(["automation", "run-now", quiet.id])
      const after = await auto(w, quiet.id)
      expect(
        after.status === "active" && after.runCount === 1 && after.lastOutcome !== "failed",
        `return null: ${JSON.stringify(after)}`,
      )
      const sessions = row<{ n: number }>(w, "SELECT count(*) AS n FROM session")?.n ?? 0
      expect(sessions === 0, `return null started a session: ${sessions}`)

      const denied = await w.vibest([
        "automation",
        "create",
        "denied",
        "--every",
        "1 hour",
        "--code",
        "return await tools.vibest.automation_remove({})",
      ])

      expect(denied.code !== 0, `forbidden tool was created: ${denied.stdout}${denied.stderr}`)

      const bad = await created(w, ["bad", "--every", "1 hour", "--code", "return { nope: true }"])
      await w.ok(["automation", "run-now", bad.id])
      const paused = await auto(w, bad.id)
      expect(
        paused.status === "paused" && paused.lastOutput?.includes("Paused:") === true,
        `bad return: ${JSON.stringify(paused)}`,
      )

      const failing = await created(w, ["failing", "--every", "1 hour", "--code", "throw new Error('boom')"])

      for (let n = 1; n <= 2; n++) {
        await w.ok(["automation", "run-now", failing.id])
        const mid = await auto(w, failing.id)
        expect(mid.status === "active" && mid.failures === n, `after ${n} failures: ${JSON.stringify(mid)}`)
      }

      await w.ok(["automation", "run-now", failing.id])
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
        const prompt = await created(w, ["ping", "--every", "1 second", "--prompt", "auto-three", "--session", entryId])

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
      await w.ok(["mcp", "add", "events", "--", process.execPath, script, pidfile])
      await w.ok(["mcp", "add", "gap", "--", process.execPath, script, truncated, "truncate"])
      const listed = await w.ok(["mcp", "ls", "events", "--events"])
      expect(listed.includes("issue.created"), `mcp ls --events: ${listed}`)

      const watch = await created(w, [
        "watch",
        "--event-server",
        "events",
        "--event",
        "issue.created",
        "--code",
        "return { state: { id: event.id } }",
      ])

      await until(
        "the event automation to see e-1 once",
        async () => (await auto(w, watch.id)).state?.id === "e-1",
        30_000,
      )
      const seen = await auto(w, watch.id)
      expect(seen.runCount === 1 && seen.status === "active", `event run: ${JSON.stringify(seen)}`)

      const position = row<{ raw: string | null }>(
        w,
        "SELECT event_position AS raw FROM automation WHERE id = ?",
        watch.id,
      )?.raw

      expect(position?.includes("cur-2") === true && position.includes("e-1"), `event position: ${position}`)

      const broken = await created(w, [
        "broken",
        "--event-server",
        "gap",
        "--event",
        "issue.created",
        "--code",
        "return null",
      ])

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
      "mcp exec from the binary confines the script, calls a tool only when the script does, rolls back store on failure, and leaves no wasm asset",
    run: async (w) => {
      await w.ok(["server", "start"])
      const ping = await w.api<{ capabilities?: Record<string, boolean> }>("/api/daemon/ping")
      expect(ping.capabilities?.codemode === true, `codemode capability: ${JSON.stringify(ping.capabilities)}`)
      const declarations = JSON.stringify(await w.api("/api/codemode/declarations"))
      expect(declarations.includes("function"), `declarations: ${declarations.slice(0, 300)}`)

      const sum = await executed(w, "return 2 + 2")
      expect(sum.parsed?.ok === true && sum.parsed.value === 4, `return 2+2: ${sum.text}`)
      const confined = await executed(w, "return process.env")
      expect(confined.parsed?.ok !== true, `process.env ran: ${confined.text}`)
      const evaluated = await executed(w, 'return eval("1")')
      expect(evaluated.parsed?.ok !== true, `eval ran: ${evaluated.text}`)
      const timed = await executed(w, "while (true) {}", ["--timeout", "1000"])
      expect(timed.parsed?.ok !== true && timed.text.toLowerCase().includes("timeout"), `while true: ${timed.text}`)

      const script = path.join(w.root, "echo-stdio.mjs")
      const pidfile = path.join(w.root, "echo.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok(["mcp", "add", "box", "--", process.execPath, script, pidfile])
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
      expect(rolled.parsed?.ok !== true && rolled.parsed?.storeWrites === undefined, `rollback: ${rolled.text}`)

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
      await w.ok(["mcp", "add", "hang", "--idle-timeout", "0", "--", process.execPath, script, pidfile])
      const started = Date.now()
      const ran = await executed(w, "return await tools.hang.sleep({})", ["--timeout", "2000"])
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
      await fs.writeFile(path.join(w.vibestHome, "plugins", "old-harness.ts"), harnessPlugin("old-harness"))
      const pathEnv = `${bin}:${w.env().PATH}`
      await w.ok(["server", "start"], { env: { PATH: pathEnv } })

      const listed = await w.json<
        Array<{ harness: string; available: boolean; error: string | null; version?: string; minVersion?: string }>
      >(["harness", "ls"], { timeoutMs: 60_000 })

      const oldie = listed.find((h) => h.harness === "oldie")
      const unread = listed.find((h) => h.harness === "unread")
      expect(
        oldie?.available === false &&
          oldie.error?.includes("too old") === true &&
          oldie.error.includes("9.0.0") &&
          oldie.error.includes("old-harness update") &&
          oldie.version === "0.1.0" &&
          oldie.minVersion === "9.0.0",
        `oldie: ${JSON.stringify(oldie)}`,
      )
      expect(unread?.error?.includes("too old") !== true, `unreadable version blocked: ${JSON.stringify(unread)}`)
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

      const listed = await w.json<Array<{ harness: string; binary: string; available: boolean; error: string | null }>>(
        ["harness", "ls"],
        { timeoutMs: 120_000 },
      )

      const grok = listed.find((h) => h.harness === "grok")
      expect(grok?.binary === "grok" && grok.available === true, `harness ls: ${JSON.stringify(grok)}`)

      const models = await w.json<{ models: Array<{ harness: string; model: string }> }>(
        ["harness", "models", "grok"],
        { timeoutMs: 120_000 },
      )

      expect(
        models.models.some((m) => m.harness === "grok" && m.model !== ""),
        `grok models: ${JSON.stringify(models).slice(0, 400)}`,
      )
      const rows = await w.api<Array<{ harness?: string }>>("/api/subscription")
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
        id: string
      }

      const pid = row<{ pid: number | null }>(w, "SELECT pid FROM session WHERE id = ?", ran.id)?.pid
      expect(pid !== undefined && pid !== null, `no pid for ${ran.id}`)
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
      await w.vibest(["stop", ran.id]).catch(() => undefined)
    },
  },
]

const machines: ReadonlyArray<Check> = [
  {
    id: "M15",
    title: "vibest status and daemon ping report the machine kind from the environment, and it is not stored",
    run: async (w) => {
      const kindOf = async () => {
        const status = await w.json<{ server: { machineKind?: string } }>(["status"])
        const ping = await w.api<{ machineKind?: string }>("/api/daemon/ping")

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
    id: "U13",
    title:
      "install.sh installs the newest stable release, --beta the newest of either channel, and with no stable release installs nothing and names --beta",
    run: async (w) => {
      const target = detectPlatformTarget()
      const script = path.join(checkout, "packages/cli/install.sh")
      const root = path.join(w.root, "u13")
      const releases = path.join(root, "releases")
      const versions = ["0.3.0-beta.1", "0.2.0", "0.2.0-beta.9", "0.1.0", "0.3.0-beta.10"]
      await fs.mkdir(path.join(releases, "latest", "download"), { recursive: true })
      await fs.writeFile(path.join(releases, "latest", "download", "version"), "0.2.0\n")
      await fs.writeFile(
        `${releases}.atom`,
        versions.map((v) => `<link href="https://github.com/vibest-dev/vibest/releases/tag/v${v}"/>`).join("\n"),
      )

      for (const version of versions) {
        const pkg = path.join(root, "pkg", version, "bin")
        await fs.mkdir(pkg, { recursive: true })
        await fs.writeFile(path.join(pkg, "vibest"), `#!/bin/sh\necho 'vibest v${version}'\n`, { mode: 0o755 })
        const download = path.join(releases, "download", `v${version}`)
        await fs.mkdir(download, { recursive: true })

        const packed = await w.run(root, [
          "tar",
          "-czf",
          path.join(download, `vibest-${target}.tar.gz`),
          "-C",
          path.join(root, "pkg", version),
          "bin",
        ])

        expect(packed.code === 0, `tar ${version}: ${packed.stderr}`)
      }

      const install = async (args: ReadonlyArray<string>, name: string) => {
        const share = path.join(root, name)

        const ran = await w.run(root, ["sh", script, ...args], {
          env: {
            VIBEST_DOWNLOAD_URL: "",
            VIBEST_RELEASES_URL: `file://${releases}`,
            VIBEST_INSTALL: share,
            VIBEST_BIN: path.join(root, `${name}-bin`),
          },
          timeoutMs: 60_000,
        })

        const current = await fs.readFile(path.join(share, "current"), "utf8").catch(() => "")

        return { ...ran, current: current.trim() }
      }

      const stable = await install([], "stable")
      expect(
        stable.code === 0 && stable.current === "0.2.0",
        `stable: ${stable.code} ${stable.current} ${stable.stderr}`,
      )
      const beta = await install(["--beta"], "beta")
      expect(beta.code === 0 && beta.current === "0.3.0-beta.10", `beta: ${beta.code} ${beta.current} ${beta.stderr}`)

      const none = path.join(root, "none")
      await fs.mkdir(path.join(none, "latest", "download"), { recursive: true })
      await fs.writeFile(path.join(none, "latest", "download", "version"), "0.0.1-beta.19\n")
      await fs.writeFile(
        path.join(root, "none.atom"),
        `<link href="https://github.com/vibest-dev/vibest/releases/tag/v0.0.1-beta.19"/>`,
      )

      const refused = await w.run(root, ["sh", script], {
        env: {
          VIBEST_DOWNLOAD_URL: "",
          VIBEST_RELEASES_URL: `file://${none}`,
          VIBEST_INSTALL: path.join(root, "none-share"),
          VIBEST_BIN: path.join(root, "none-bin"),
        },
      })

      expect(
        refused.code !== 0 && refused.stderr.includes("no stable release yet") && refused.stderr.includes("--beta"),
        `no stable: ${refused.code} ${refused.stderr}`,
      )
    },
  },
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
        await fs.writeFile(path.join(bin, "sleeper"), "#!/bin/sh\nsleep 120\n", { mode: 0o755 })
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
        interruptKey: "ctrl-c",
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

        await Bun.sleep(3000)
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
    title: "a subagent's status change reaches vibest ls without a multi-second wait",
    run: async (w) => {
      const p = await piProject(w, "s13")

      try {
        const sub = await p.runSub("status")
        await until("the subagent is held", () => p.model.held() > 0, 60_000)

        const statusOf = async () =>
          (await w.json<{ sessions: Array<{ id: string; status: string }> }>(["ls"], { cwd: p.repo })).sessions.find(
            (s) => s.id === sub,
          )?.status

        const before = await statusOf()
        expect(before === "working" || before === "blocked", `status while the model is held: ${before}`)
        const started = Date.now()
        p.model.release()
        await until("the session is idle", async () => (await statusOf()) === "idle", 8_000)
        expect(Date.now() - started < 8_000, `status took ${Date.now() - started}ms`)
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
      "mcp add, ls, call, search and remove drive a stdio server; one pool serves both calls; idle 0 drops it; its cwd cache is not the unfixed one",
    run: async (w) => {
      const script = path.join(w.root, "stdio-mcp.mjs")
      const pooled = path.join(w.root, "pooled.pid")
      const evicted = path.join(w.root, "evicted.pid")
      await fs.writeFile(script, stdioMcpSource)
      await w.ok(["server", "start"])
      await w.ok(["mcp", "add", "demo", "--cwd", w.repository, "--", process.execPath, script, pooled])
      const list = JSON.parse(await w.ok(["mcp", "ls"])) as Array<ServerInfo>
      const demo = list.find((s) => s.name === "demo")
      expect(demo?.type === "local", `mcp ls: ${JSON.stringify(list)}`)
      const tools = await w.ok(["mcp", "ls", "demo"])
      expect(tools.includes("pid"), `mcp ls demo: ${tools}`)
      const first = await w.ok(["mcp", "call", "demo", "pid", "{}"])
      const second = await w.ok(["mcp", "call", "demo", "pid", "{}"])
      const pid = Number(await fs.readFile(pooled, "utf8"))
      expect(first.includes(String(pid)) && second.includes(String(pid)), `calls: ${first} ${second}`)
      const found = await w.ok(["mcp", "search", "pid"])
      expect(found.includes("pid") && found.includes("demo"), `search: ${found}`)

      const cache = await fs
        .readFile(path.join(w.vibestHome, "cache", "mcp-metadata-cache.json"), "utf8")
        .catch(() => "")

      expect(cache.includes("demo"), `cwd server not cached: ${cache.slice(0, 200)}`)
      await w.ok(["mcp", "remove", "demo"])
      const left = JSON.parse(await w.ok(["mcp", "ls"])) as Array<ServerInfo>
      expect(!left.some((s) => s.name === "demo"), `removed server still listed: ${JSON.stringify(left)}`)
      const gone = await w.vibest(["mcp", "call", "demo", "pid", "{}"])
      expect(gone.code !== 0, `call after remove: ${gone.stdout}`)

      await w.ok(["mcp", "add", "brief", "--idle-timeout", "0", "--", process.execPath, script, evicted])
      await w.ok(["mcp", "call", "brief", "pid", "{}"])
      const brief = Number(await fs.readFile(evicted, "utf8"))
      await until("the idle-0 server to exit", () => dead(brief), 15_000)

      const memory = await fs
        .readFile(path.join(w.vibestHome, "cache", "mcp-metadata-cache.json"), "utf8")
        .catch(() => "")

      expect(!memory.includes("brief"), `unfixed server was written to the cache: ${memory.slice(0, 300)}`)

      const token = "vbe-bearer-token-not-on-disk"

      const remote = await w.vibest([
        "mcp",
        "add",
        "sealed",
        "--url",
        "http://127.0.0.1:9/mcp",
        "--bearer-token",
        token,
      ])

      expect(remote.code === 0, `mcp add bearer: ${remote.stdout}${remote.stderr}`)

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
