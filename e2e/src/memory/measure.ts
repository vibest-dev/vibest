import fs from "node:fs/promises"
import http from "node:http"
import path from "node:path"

import { buildBinaries } from "../../../packages/cli/script/build.ts"
import { PROJECT_HEADER, PROTOCOL_HEADER } from "../../../packages/schema/src/headers.ts"
import { entryModel, piDir } from "../fake-model.ts"
import { isolatedCore } from "../scenarios/hc.ts"
import { project } from "../scenarios/inbox.ts"
import { compiled, expect, harnesses, runId, until, vibestd, type World } from "../world.ts"

export interface Sample {
  readonly label: string
  readonly natural: number
  readonly naturalHeap: number
  readonly footprint: number
  readonly rss: number
  readonly heap: number
  readonly extra: number
  readonly outside: number
  readonly settled: { readonly footprint: number; readonly heapCapacity: number; readonly tries: number }
  readonly objects: number
  readonly cpu: number
}

type Probed = {
  readonly at: number
  readonly error?: string
  readonly footprint: number
  readonly rss: number
  readonly natural: { readonly footprint: number; readonly heap: number }
  readonly stats: { readonly heapSize: number; readonly extraMemorySize: number; readonly objectCount: number }
  readonly settled: { readonly footprint: number; readonly heapCapacity: number; readonly tries: number }
}

export const buildProbed = async (out: string) => {
  const code = await buildBinaries([{ outfile: out }], {
    entry: path.join(import.meta.dirname, "probed-vibestd.ts"),
    harnessesDir: harnesses,
    prebuiltHarnesses: true,
  })

  expect(code === 0, `building the probed vibestd exited ${code}`)
}

export const mb = (bytes: number) => Math.round(bytes / 104_857.6) / 10

const cpuSeconds = (pid: number) =>
  Bun.spawnSync({ cmd: ["ps", "-p", String(pid), "-o", "time="] })
    .stdout.toString()
    .trim()
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part), 0)

export class Meter {
  readonly samples: Array<Sample> = []
  private pid: number | undefined

  private constructor(
    readonly w: World,
    readonly dir: string,
    readonly bin: string,
    readonly env: Record<string, string>,
  ) {}

  static async create(w: World, binary: string) {
    const dir = path.join(w.root, "memory-probe")
    const bin = path.join(dir, "bin", "vibest")
    const probed = path.join(dir, "libexec", "vibestd")
    await fs.mkdir(path.dirname(bin), { recursive: true })
    await fs.mkdir(path.dirname(probed), { recursive: true })
    await fs.copyFile(compiled, bin)
    await fs.copyFile(binary, probed)
    await fs.chmod(bin, 0o755)
    await fs.chmod(probed, 0o755)

    return new Meter(w, dir, bin, { VIBEST_MEMORY_PROBE: dir })
  }

  async start(cwd: string) {
    const r = await this.w.run(cwd, [this.bin, "server", "start"], { env: this.env })
    expect(
      r.code === 0,
      `the probe install's vibest server start exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`,
    )
  }

  async sample(label: string, ask: { snapshot?: string | undefined } = {}): Promise<Sample> {
    const pid = await this.w.serverPid()
    expect(pid !== undefined, "vibestd is not running")
    expect(this.pid === undefined || this.pid === pid, `vibestd ${this.pid} was replaced by ${pid}`)
    this.pid = pid
    const out = path.join(this.dir, `${pid}.json`)
    const asked = Date.now()

    await fs.writeFile(path.join(this.dir, `${pid}.request`), JSON.stringify({ label, ...ask }))
    process.kill(pid!, "SIGUSR2")
    let probed: Probed | undefined
    await until(
      `the memory probe of vibestd ${pid}`,
      async () => {
        probed = await fs
          .readFile(out, "utf8")
          .then((t) => JSON.parse(t) as Probed)
          .catch(() => undefined)

        return probed !== undefined && probed.at >= asked
      },
      120_000,
    )

    expect(probed!.error === undefined, `the memory probe of vibestd ${pid} failed: ${probed!.error}`)

    const s: Sample = {
      label,
      natural: probed!.natural.footprint,
      naturalHeap: probed!.natural.heap,
      footprint: probed!.footprint,
      rss: probed!.rss,
      heap: probed!.stats.heapSize,
      extra: probed!.stats.extraMemorySize,
      outside: probed!.settled.footprint - probed!.settled.heapCapacity,
      settled: probed!.settled,
      objects: probed!.stats.objectCount,
      cpu: cpuSeconds(pid!),
    }

    this.samples.push(s)
    console.log(
      `${label.padEnd(30)} natural ${mb(s.natural)} MB (heap ${mb(s.naturalHeap)})  footprint ${mb(s.footprint)} MB  rss ${mb(s.rss)} MB  js heap ${mb(s.heap)} MB  extra ${mb(s.extra)} MB  outside the heap ${mb(s.outside)} MB (footprint ${mb(s.settled.footprint)} MB, heap capacity ${mb(s.settled.heapCapacity)} MB after ${s.settled.tries} tries)  objects ${s.objects}  cpu ${s.cpu.toFixed(1)} s`,
    )

    return s
  }
}

type Listed = { readonly state: string; readonly execution: { readonly outcome: string | null } | null }

export const settle = async (w: World, cwd: string, ms = 2_000) => {
  await until(
    "every session idle",
    async () =>
      (await w.json<{ data: Array<Listed> }>(["ls"], { cwd })).data.every(
        (s) => s.state !== "running" && (s.execution === null || s.execution.outcome !== null),
      ),
    180_000,
  )
  await Bun.sleep(ms)
}

export const watcher = async (w: World, repo: string) => {
  let events = 0
  const ping = (await vibestd(w, repo, "GET", "/api/server/ping")).result as { protocol: number }
  const located = await vibestd(w, repo, "GET", `/api/project/location?directory=${encodeURIComponent(repo)}`)
  const { projectId } = located.result as { projectId: string }

  const req = http.request(
    {
      socketPath: path.join(w.vibestHome, "vibest.sock"),
      method: "GET",
      path: "/api/event",
      headers: { [PROJECT_HEADER]: projectId, [PROTOCOL_HEADER]: String(ping.protocol) },
    },
    (res) => res.on("data", () => events++),
  )

  req.on("error", () => {})
  req.end()

  return { events: () => events, close: () => req.destroy() }
}

export const treePeak = async <A>(root: number, during: Promise<A>) => {
  let peak = 0
  let done = false
  const result = during.finally(() => (done = true))

  while (!done) {
    const rows = Bun.spawnSync({ cmd: ["ps", "-A", "-o", "pid=,ppid=,rss="] })
      .stdout.toString()
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))

    const tree = new Set([root])

    for (let grew = true; grew;) {
      grew = false

      for (const [pid, ppid] of rows) if (!tree.has(pid!) && tree.has(ppid!)) grew = tree.add(pid!) !== undefined
    }

    peak = Math.max(
      peak,
      rows.reduce((sum, [pid, , rss]) => (tree.has(pid!) ? sum + rss! * 1024 : sum), 0),
    )
    await Bun.sleep(100)
  }

  return { value: await result, peak }
}

export const growth = (ys: ReadonlyArray<number>) => {
  const steps = ys
    .slice(1)
    .map((y, i) => y - ys[i]!)
    .sort((a, b) => a - b)

  return steps.length === 0 ? 0 : steps[Math.floor((steps.length - 1) / 2)]!
}

export const workload = async (w: World, meter: Meter) => {
  const model = entryModel()
  const pi = await piDir(w, "pi-memory", model.url)
  const core = await isolatedCore(w, pi, "hc", meter.env)
  w.ownRuntimes.add("hc")
  const repo = await project(w, "memory")
  await meter.start(repo)
  await w.entry({ runtime: "hc", hc: { run: core.hc }, cwd: repo, processEnv: meter.env })
  let message = 0

  const run = (i: number) =>
    runId(
      w,
      { harness: "pi", flags: ["--runtime", "hc", "--env", `PI_CODING_AGENT_DIR=${pi}`], prompt: `task ${i}` },
      {
        cwd: repo,
        timeoutMs: 90_000,
      },
    )

  return {
    repo,
    start: async (n: number) => {
      const ids: Array<string> = []

      for (let i = 0; i < n; i++) ids.push(await run(i))

      return ids
    },
    send: async (ids: ReadonlyArray<string>, rounds: number) => {
      for (let r = 0; r < rounds; r++) {
        for (const id of ids) await w.ok(["send", id, "--", `message ${++message}`], { cwd: repo })
        await settle(w, repo, 0)
      }
    },
    archive: async (ids: ReadonlyArray<string>) => {
      for (const id of ids) await w.ok(["archive", id], { cwd: repo })
    },
    stop: async () => {
      await core.stop()
      model.stop()
    },
  }
}
