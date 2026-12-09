import fs from "node:fs/promises"
import path from "node:path"
import util from "node:util"

import { stdioMcpSource } from "../fixtures/stdio-mcp.ts"
import { type HarnessInfo, usable } from "../harness-info.ts"
import { World } from "../world.ts"
import { capture } from "../world/user-env.ts"
import { buildProbed, growth, mb, Meter, settle, treePeak, watcher, workload } from "./measure.ts"

const { values } = util.parseArgs({
  args: process.argv.slice(2),
  options: {
    sessions: { type: "string", default: "6" },
    rounds: { type: "string", default: "3" },
    cycles: { type: "string", default: "10" },
    hold: { type: "boolean", default: false },
    watchers: { type: "string", default: "2" },
    calls: { type: "string", default: "20" },
    binary: { type: "string" },
    snapshots: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
})

const n = Number(values.sessions)
const rounds = Number(values.rounds)
const cycles = Number(values.cycles)
const calls = Number(values.calls)
const w = await World.create(capture())

console.log(`world ${w.root}`)

try {
  const binary = values.binary ?? path.join(w.root, "vibestd-probed")

  if (values.binary === undefined) await buildProbed(binary)
  const meter = await Meter.create(w, binary)
  const snap = (label: string) => (values.snapshots ? path.join(w.root, `${label}.heapsnapshot`) : undefined)
  await w.ok(["server", "start"], { env: meter.env })
  await Bun.sleep(3_000)
  await meter.sample("started, nothing loaded", { snapshot: snap("start") })
  const work = await workload(w, meter)
  await settle(w, work.repo)
  await meter.sample("entry session")

  await w.ok(["api", "harness.list"], { cwd: work.repo, timeoutMs: 120_000 })
  await meter.sample("harness.list (model cache)")

  const script = path.join(w.root, "stdio-mcp.mjs")
  await fs.writeFile(script, stdioMcpSource)
  await w.ok([
    "api",
    "mcp.add",
    "--server",
    "demo",
    "--data",
    JSON.stringify({
      type: "local",
      command: [process.execPath, script, path.join(w.root, "mcp.pid")],
      cwd: work.repo,
    }),
  ])

  for (let i = 0; i < calls; i++)
    await w.ok(
      [
        "api",
        "mcp.call",
        "--server",
        "demo",
        "--tool",
        "echo",
        "--data",
        JSON.stringify({ arguments: { text: "x".repeat(4096) } }),
      ],
      { cwd: work.repo },
    )
  await meter.sample(`${calls} MCP calls`)

  const automation = JSON.parse(
    await w.ok(
      [
        "api",
        "automation.create",
        "--name",
        "memory",
        "--data",
        JSON.stringify({
          trigger: { type: "every", every: "1 hour" },
          action: { type: "code", code: "return { state: { n: 1 } }" },
        }),
      ],
      {
        cwd: work.repo,
      },
    ),
  ) as { id: string }

  for (let i = 0; i < calls; i++)
    await w.ok(["api", "automation.runNow", "--automation-id", automation.id], { cwd: work.repo })
  await meter.sample(`${calls} automation runs`)

  const watchers = await Promise.all(Array.from({ length: Number(values.watchers) }, () => watcher(w, work.repo)))
  await meter.sample(`${values.watchers} Watch subscribers`)
  const held = values.hold ? await work.start(n) : []
  const ends: Array<number> = []

  for (let c = 1; c <= cycles; c++) {
    const ids = values.hold ? held : await work.start(n)
    await settle(w, work.repo)
    await meter.sample(`cycle ${c}: ${n} live`)
    await work.send(ids, rounds)
    await settle(w, work.repo)
    await meter.sample(`cycle ${c}: +${n * rounds} messages`)

    const listing = await treePeak(
      (await w.serverPid())!,
      w
        .json<{ data: Array<HarnessInfo> }>(["api", "harness.list"], { cwd: work.repo, timeoutMs: 120_000 })
        .then((listed) =>
          Promise.all(
            listed.data
              .filter(usable)
              .map((h) =>
                w.vibest(["api", "harness.models", "--harness", h.id], { cwd: work.repo, timeoutMs: 120_000 }),
              ),
          ),
        ),
    )

    console.log(`cycle ${c}: harness.list and harness.models, vibestd and its children peak at ${mb(listing.peak)} MB`)

    if (!values.hold) await work.archive(ids)
    await settle(w, work.repo)
    ends.push((await meter.sample(`cycle ${c}: end`, { snapshot: c === cycles ? snap("end") : undefined })).footprint)
  }

  for (const x of watchers) x.close()
  console.log(`Watch events seen: ${watchers.map((x) => x.events()).join(", ")}`)
  console.log(
    `cycle ends (footprint MB): ${ends.map(mb).join(" ")}; median growth after the first: ${mb(growth(ends.slice(1)))} MB per cycle; natural readings (no forced collection): ${meter.samples.map((s) => mb(s.natural)).join(" ")}`,
  )

  if (process.platform === "darwin")
    await Bun.write(
      path.join(w.root, "vmmap.txt"),
      Bun.spawnSync({ cmd: ["vmmap", "--summary", String(await w.serverPid())] }).stdout,
    )
  await Bun.write(path.join(w.root, "memory.json"), JSON.stringify(meter.samples, null, 1))
  await work.stop()
} finally {
  if (!values.keep) await w.close()
}

process.exit(0)
