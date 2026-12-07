import { heapStats, profile } from "bun:jsc"
import fs from "node:fs"
import path from "node:path"

type Ask = { readonly label?: string; readonly snapshot?: string; readonly profile?: "start" | "stop" }

const dir = process.env.VIBEST_MEMORY_PROBE

delete process.env.BUN_JSC_logGC

const report = (ask: Ask, natural: { footprint: number; heap: number }, functions?: string) => {
  Bun.gc(true)
  Bun.gc(true)
  const stats = heapStats()
  const footprint = Bun.unsafe.memoryFootprint() ?? process.memoryUsage.rss()

  if (ask.snapshot) fs.writeFileSync(ask.snapshot, JSON.stringify(Bun.generateHeapSnapshot()))
  const out = path.join(dir!, `${process.pid}.json`)
  const body = { at: Date.now(), natural, footprint, rss: process.memoryUsage.rss(), stats, functions }
  fs.writeFileSync(`${out}.tmp`, JSON.stringify(body))
  fs.renameSync(`${out}.tmp`, out)
}

if (dir) {
  let stop = () => {}
  let profiled: Promise<{ functions: string }> | undefined

  process.on("SIGUSR2", () => {
    const request = path.join(dir, `${process.pid}.request`)
    const ask: Ask = fs.existsSync(request) ? JSON.parse(fs.readFileSync(request, "utf8")) : {}
    fs.rmSync(request, { force: true })
    fs.writeSync(2, `[probe] ${Date.now()} ${ask.label ?? ""}\n`)
    const natural = { footprint: Bun.unsafe.memoryFootprint() ?? 0, heap: heapStats().heapSize }

    if (ask.profile === "start") profiled = profile(() => new Promise<void>((resolve) => (stop = resolve)), 1000)

    if (ask.profile !== "stop" || profiled === undefined) return report(ask, natural)
    stop()
    const done = profiled
    profiled = undefined
    void done.then((p) => report(ask, natural, p.functions))
  })
}
