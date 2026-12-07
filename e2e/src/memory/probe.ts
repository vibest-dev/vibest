import { heapStats } from "bun:jsc"
import fs from "node:fs"
import path from "node:path"

type Ask = { readonly snapshot?: string }

const dir = process.env.VIBEST_MEMORY_PROBE

const kb = (rollup: string, field: string) =>
  Number(rollup.match(new RegExp(`^${field}:\\s+(\\d+) kB$`, "m"))![1]) * 1024

const linuxFootprint = () => {
  const rollup = fs.readFileSync("/proc/self/smaps_rollup", "utf8")

  return kb(rollup, "Pss_Anon") + kb(rollup, "Pss_Shmem") - kb(rollup, "LazyFree")
}

const footprint = () => (process.platform === "linux" ? linuxFootprint() : Bun.unsafe.memoryFootprint()!)

if (dir)
  process.on("SIGUSR2", () => {
    const request = path.join(dir, `${process.pid}.request`)
    const ask: Ask = fs.existsSync(request) ? JSON.parse(fs.readFileSync(request, "utf8")) : {}
    fs.rmSync(request, { force: true })
    const natural = { footprint: footprint(), heap: heapStats().heapSize }
    Bun.gc(true)
    Bun.gc(true)
    const stats = heapStats()

    if (ask.snapshot) fs.writeFileSync(ask.snapshot, JSON.stringify(Bun.generateHeapSnapshot()))
    const out = path.join(dir, `${process.pid}.json`)
    const body = { at: Date.now(), natural, footprint: footprint(), rss: process.memoryUsage.rss(), stats }
    fs.writeFileSync(`${out}.tmp`, JSON.stringify(body))
    fs.renameSync(`${out}.tmp`, out)
  })
