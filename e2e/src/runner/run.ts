import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { endNoted, reapEndedRuns, startWatch, survivors } from "@vibest/vitest/reap"

import type { Check } from "../check.ts"
import {
  binary,
  checkout,
  compiled,
  compiledCli,
  harnesses,
  eventSnapshot,
  method,
  releaseStandIn,
  removeExpiredWorlds,
  removeWorldDir,
  Skip,
  World,
} from "../world.ts"
import { privateIn, redactor } from "../world/redact.ts"
import { userPrivateValues } from "../world/shadow.ts"
import { capture } from "../world/user-env.ts"
import { cached, cacheKeys, rememberPasses, type Sources } from "./cache.ts"
import { herdrSessionsIn, userConfigHome } from "./cleanup.ts"
import { changedUserFiles, herdrSessionsLeft, historyNaming, userFileHashes } from "./invariants.ts"
import { lastMs, pool, saveMs, shared } from "./pool.ts"

export type Outcome = "pass" | "cached" | "fail" | "skip" | "flaky-under-load"

type Result = {
  id: string
  area: string
  tier: string
  title: string
  outcome: Outcome
  startedAt: string
  ms: number
  root: string
  detail?: string
}

export type Selected = { readonly area: string; readonly check: Check; readonly id: string }

type Selection =
  | { readonly noCache: true; readonly selected: ReadonlyArray<Selected> }
  | { readonly noCache: boolean; readonly selected: ReadonlyArray<Selected & { readonly sources: Sources }> }

export const runChecks = async (
  o: Selection & {
    readonly jobs: number | undefined
    readonly strict: boolean
    readonly evidenceRoot: string
  },
) => {
  const { selected, jobs, strict } = o
  const words = await userPrivateValues()

  if (!(await Bun.file(binary).exists())) {
    console.error(`no ${binary}; run pnpm run build first`)
    process.exit(1)
  }

  if (method !== "build" && !(await Bun.file(path.join(harnesses, "pi/extension.mjs")).exists())) {
    const probeHome = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-assets-"))
    const registry = releaseStandIn()

    try {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith("VIBEST_"),
        ),
      )

      const started = Bun.spawnSync([binary, "server", "start"], {
        cwd: probeHome,
        env: { ...env, VIBEST_HOME: probeHome, npm_config_registry: `http://127.0.0.1:${registry.port}` },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 30_000,
      })

      if (started.exitCode !== 0) {
        console.error(`failed to materialize embedded assets from ${binary}: ${started.stderr.toString()}`)
        process.exit(1)
      }

      const assetsRoot = path.join(probeHome, "cache", "assets")
      const entries = await fs.readdir(assetsRoot)
      const first = entries.find((e) => !e.startsWith("."))

      if (!first) {
        console.error(`no embedded assets materialized under ${assetsRoot}`)
        process.exit(1)
      }

      await fs.cp(path.join(assetsRoot, first, "harnesses"), harnesses, { recursive: true })
    } finally {
      const pidText = await fs.readFile(path.join(probeHome, "vibestd.json"), "utf8").catch(() => "")
      const match = /"pid"\s*:\s*(\d+)/.exec(pidText)

      if (match) {
        try {
          process.kill(Number(match[1]), "SIGTERM")
        } catch {}
      }

      await fs.rm(probeHome, { recursive: true, force: true })
      await registry.stop(true)
    }
  }

  for (const built of [binary, path.join(harnesses, "pi/extension.mjs")]) {
    if (!(await Bun.file(built).exists())) {
      console.error(`no ${built}; run pnpm run build first`)
      process.exit(1)
    }
  }

  await reapEndedRuns()

  const tracked = path.join(os.tmpdir(), `vibest-reap-e2e-${process.pid}`)

  await fs.writeFile(tracked, "")

  process.env.VIBEST_REAP_FILE = tracked

  startWatch(process.pid, tracked)

  const login = capture()

  await removeExpiredWorlds({ sessionsDir: herdrSessionsIn(userConfigHome(login)) })

  const run = `${new Date().toISOString().replace(/[:.]/g, "-")}-${method}`
  const evidence = path.join(o.evidenceRoot, run)

  await fs.mkdir(evidence, { recursive: true })

  const worlds: Array<string> = []
  const userFilesBefore = await userFileHashes()
  const redact = redactor(login, words)

  const once = async ({ area, check }: Selected, evidenceName: string): Promise<Result> => {
    const startedAt = new Date()
    const world = await World.create(login, words)
    worlds.push(world.root)
    let outcome: Outcome = "pass"
    let detail: string | undefined

    const problem = (text: string) => {
      outcome = "fail"
      detail = `${detail ? `${detail}\n` : ""}${text}`
    }

    try {
      if (check.entry) await world.entry()
      await check.run(world, evidence)
    } catch (e) {
      outcome = e instanceof Skip ? "skip" : "fail"
      detail = redact(e instanceof Error ? e.message : String(e))
    }

    const foreign = world.foreignTerminals()

    if (foreign.length > 0) problem(`terminals outside this check's herdr sessions: ${foreign.join(", ")}`)
    await world.close().catch((cause: unknown) => problem(`closing the world: ${String(cause)}`))

    const snapshot = eventSnapshot(world.vibestHome)

    if (snapshot !== undefined)
      await fs.writeFile(path.join(evidence, `${evidenceName}.events.json`), redact(JSON.stringify(snapshot, null, 2)))
    const left = await herdrSessionsLeft(world.herdrSessions, world.herdrSession)

    if (left.length > 0) problem(`herdr sessions left after the check: ${left.join(", ")}`)
    await fs.writeFile(path.join(evidence, `${evidenceName}.json`), redact(JSON.stringify(world.log, null, 2)))

    if (outcome !== "fail") {
      await removeWorldDir(world.root)

      if (
        await fs.stat(world.root).then(
          () => true,
          () => false,
        )
      )
        problem(`world left at ${world.root}`)
    }

    const still = survivors(tracked, world.root)

    if (still.length > 0) {
      problem(`processes still alive: ${still.join("; ")}`)
      await endNoted(tracked, world.root)
    }

    return {
      id: check.id,
      area,
      tier: check.tier ?? "gate",
      title: check.title,
      outcome,
      startedAt: startedAt.toISOString(),
      ms: Date.now() - startedAt.getTime(),
      root: world.root,
      ...(detail && { detail }),
    }
  }

  const print = (r: Result) =>
    console.log(
      `${r.outcome.toUpperCase().padEnd(4)} ${r.area}: ${r.id} ${r.title} (${(r.ms / 1000).toFixed(1)} s)${r.detail ? `\n     ${r.detail.split("\n").join("\n     ")}` : ""}`,
    )

  const t0 = Date.now()
  const results = new Map<string, Result>()

  const cacheDir = path.join(shared, "cache")

  const keyOf = await cacheKeys({
    login,
    binaries: [binary, compiled, compiledCli],
    harnesses,
    method,
    userFiles: userFilesBefore,
  })

  const cacheable = o.noCache ? [] : o.selected.filter((c) => (c.check.tier ?? "gate") === "gate")
  const keys = new Map(await Promise.all(cacheable.map(async (c) => [c.id, await keyOf(c.sources, c.id)] as const)))

  for (const c of cacheable)
    if (await cached(keys.get(c.id)!, cacheDir)) {
      const r: Result = {
        id: c.id,
        area: c.area,
        tier: c.check.tier ?? "gate",
        title: c.check.title,
        outcome: "cached",
        startedAt: new Date().toISOString(),
        ms: 0,
        root: "",
      }

      results.set(c.id, r)
      print(r)
    }

  const known = await lastMs()

  const longestFirst = selected
    .filter((c) => !results.has(c.id))
    .sort((a, b) => (known[b.id] ?? 60_000) - (known[a.id] ?? 60_000))

  await pool(
    longestFirst,
    async (c) => {
      const r = await once(c, c.id)
      results.set(c.id, r)
      print(r)
    },
    jobs,
  )

  for (const c of selected.filter((c) => results.get(c.id)?.outcome === "fail")) {
    console.log(`RERUN ${c.id} alone`)
    const again = await once(c, `${c.id}.alone`)
    print(again)

    if (again.outcome === "pass") results.set(c.id, { ...results.get(c.id)!, outcome: "flaky-under-load" })
  }

  const ordered = selected.map((c) => results.get(c.id)!)

  await saveMs(Object.fromEntries(ordered.filter((r) => r.outcome === "pass").map((r) => [r.id, r.ms])))

  const stillRunning = survivors(tracked)

  if (stillRunning.length > 0) await endNoted(tracked)

  const changed = changedUserFiles(userFilesBefore, await userFileHashes())
  const typedIntoHistory = await historyNaming(worlds)

  const leaked = (
    await Promise.all(
      (await fs.readdir(evidence, { recursive: true, withFileTypes: true }))
        .filter((e) => e.isFile())
        .map(async (e) => {
          const file = path.join(e.parentPath, e.name)

          return privateIn(await fs.readFile(file, "utf8"), words).length > 0 ? [path.relative(evidence, file)] : []
        }),
    )
  ).flat()

  const invariants = [
    ...(changed.length ? [`user files changed during the run: ${changed.join(", ")}`] : []),
    ...(typedIntoHistory.length
      ? [`commands typed in this run's worlds reached the user's shell history: ${typedIntoHistory.join(", ")}`]
      : []),
    ...(leaked.length ? [`evidence holds a user model, provider or account value: ${leaked.join(", ")}`] : []),
    ...(stillRunning.length > 0 ? [`processes still alive: ${stillRunning.join("; ")}`] : []),
  ]

  for (const line of invariants) console.log(`FAIL ${line}`)

  await rememberPasses(
    cacheable.filter((c) => results.get(c.id)?.outcome === "pass").map((c) => ({ key: keys.get(c.id)!, id: c.id })),
    invariants,
    cacheDir,
  )

  await fs.writeFile(
    path.join(evidence, "report.json"),
    redact(
      JSON.stringify({ wallMs: Date.now() - t0, userFiles: userFilesBefore, invariants, results: ordered }, null, 2),
    ),
  )

  const count = (o: Outcome) => ordered.filter((r) => r.outcome === o).length

  console.log(
    `\n${count("pass")} passed, ${count("cached")} cached, ${count("fail")} failed, ${count("flaky-under-load")} flaky under load, ${count("skip")} skipped in ${((Date.now() - t0) / 1000).toFixed(0)} s; evidence in ${path.relative(checkout, evidence)}`,
  )

  await fs.rm(tracked, { force: true })

  process.exit(count("fail") || count("flaky-under-load") || invariants.length || (strict && count("skip")) ? 1 : 0)
}
