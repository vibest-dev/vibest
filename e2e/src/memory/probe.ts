import { heapStats, memoryUsage } from "bun:jsc"
import fs from "node:fs"
import path from "node:path"

type Ask = { readonly snapshot?: string }

class NoSmapsField extends Error {}

const dir = process.env.VIBEST_MEMORY_PROBE

const kb = (rollup: string, field: string) => {
  const found = rollup.match(new RegExp(`^${field}:\\s+(\\d+) kB$`, "m"))

  if (found === null)
    throw new NoSmapsField(`/proc/self/smaps_rollup has no ${field} line; this kernel is too old for the memory probe`)

  return Number(found[1]) * 1024
}

const linuxFootprint = () => {
  const rollup = fs.readFileSync("/proc/self/smaps_rollup", "utf8")

  return kb(rollup, "Pss_Anon") + kb(rollup, "Pss_Shmem") - kb(rollup, "LazyFree")
}

const footprint = () => (process.platform === "linux" ? linuxFootprint() : Bun.unsafe.memoryFootprint()!)

const reading = () => {
  const s = heapStats()

  const rollup = process.platform === "linux" ? fs.readFileSync("/proc/self/smaps_rollup", "utf8") : ""

  const raw =
    process.platform === "linux"
      ? { anon: kb(rollup, "Pss_Anon"), lazy: kb(rollup, "LazyFree"), dirty: kb(rollup, "Private_Dirty") }
      : {}

  return {
    footprint: footprint(),
    heap: s.heapSize,
    capacity: s.heapCapacity,
    extra: s.extraMemorySize,
    malloc: memoryUsage().current,
    ...raw,
  }
}

const measure = async (ask: Ask) => {
  const natural = { footprint: footprint(), heap: heapStats().heapSize }
  Bun.gc(true)
  Bun.gc(true)
  const stats = heapStats()

  if (ask.snapshot) fs.writeFileSync(ask.snapshot, JSON.stringify(Bun.generateHeapSnapshot()))
  const collected = { footprint: footprint(), rss: process.memoryUsage.rss() }
  const readings = [reading()]

  for (const ms of [200, 1000, 3000]) {
    await Bun.sleep(ms)
    Bun.gc(true)
    readings.push(reading())
  }

  Bun.shrink()
  await Bun.sleep(1000)
  readings.push(reading())
  await Bun.sleep(5000)
  readings.push(reading())

  return { natural, ...collected, stats, readings }
}

type Answer = Awaited<ReturnType<typeof measure>> | { readonly error: string }

const answer = (out: string, body: Answer) => {
  fs.writeFileSync(`${out}.tmp`, JSON.stringify({ at: Date.now(), ...body }))
  fs.renameSync(`${out}.tmp`, out)
}

if (dir)
  process.on("SIGUSR2", async () => {
    const request = path.join(dir, `${process.pid}.request`)
    const ask: Ask = fs.existsSync(request) ? JSON.parse(fs.readFileSync(request, "utf8")) : {}
    fs.rmSync(request, { force: true })
    const out = path.join(dir, `${process.pid}.json`)

    try {
      answer(out, await measure(ask))
    } catch (error) {
      if (!(error instanceof NoSmapsField)) throw error
      answer(out, { error: error.message })
    }
  })
