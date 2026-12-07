import { heapStats } from "bun:jsc"
import fs from "node:fs"
import path from "node:path"

type Ask = { readonly snapshot?: string }

const dir = process.env.VIBEST_MEMORY_PROBE

if (dir)
  process.on("SIGUSR2", () => {
    const request = path.join(dir, `${process.pid}.request`)
    const ask: Ask = fs.existsSync(request) ? JSON.parse(fs.readFileSync(request, "utf8")) : {}
    fs.rmSync(request, { force: true })
    const natural = { footprint: Bun.unsafe.memoryFootprint() ?? process.memoryUsage.rss(), heap: heapStats().heapSize }
    Bun.gc(true)
    Bun.gc(true)
    const stats = heapStats()
    const footprint = Bun.unsafe.memoryFootprint() ?? process.memoryUsage.rss()

    if (ask.snapshot) fs.writeFileSync(ask.snapshot, JSON.stringify(Bun.generateHeapSnapshot()))
    const out = path.join(dir, `${process.pid}.json`)
    const body = { at: Date.now(), natural, footprint, rss: process.memoryUsage.rss(), stats }
    fs.writeFileSync(`${out}.tmp`, JSON.stringify(body))
    fs.renameSync(`${out}.tmp`, out)
  })
