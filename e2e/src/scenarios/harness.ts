import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect, type World } from "../world.ts"

const HARNESSES = ["claude", "pi", "agy", "grok", "opencode"] as const

type Listed = { harness: string; binary: string; available: boolean; error: string | null }

type Models = {
  models: Array<{ harness: string; model: string }>
  harnesses: Array<{ harness: string; listedAt: number | null; problem: string | null }>
}

const listed = (w: World) => w.json<Array<Listed>>(["harness", "ls"], { timeoutMs: 120_000 })

const checks: ReadonlyArray<Check> = [
  {
    id: "H8",
    title:
      "agy, grok and opencode are loaded by default: with no plugin configured, `harness ls` lists agy, grok and opencode; on a PATH without their binaries vibestd starts, their plugins are active, and each is listed unavailable saying it is not on PATH",
    run: async (w) => {
      const all = await listed(w)
      expect(
        ["agy", "grok", "opencode"].every((h) => all.some((e) => e.harness === h)),
        `entries: ${JSON.stringify(all)}`,
      )
      await w.stopServer()
      const bin = path.join(w.root, "no-harness-bin")
      await fs.mkdir(bin, { recursive: true })
      const node = Bun.which("node")

      if (node !== null) await fs.symlink(node, path.join(bin, "node"))
      const env = { PATH: bin + ":/usr/bin:/bin" }

      try {
        const plugins = await w.activePlugins({ env })
        expect(
          ["vibest.harness-agy", "vibest.harness-grok", "vibest.harness-opencode"].every((id) => plugins.includes(id)),
          `plugins: ${JSON.stringify(plugins)}`,
        )
        const missing = await w.json<Array<Listed>>(["harness", "ls"], { env, timeoutMs: 120_000 })

        for (const id of ["agy", "grok", "opencode"]) {
          const entry = missing.find((e) => e.harness === id)
          expect(
            entry !== undefined && !entry.available && !!entry.error?.includes("not on PATH"),
            `${id}: ${JSON.stringify(entry)}`,
          )
        }
      } finally {
        await w.stopServer()
      }
    },
  },
  {
    id: "H1",
    covers: ["H2", "H3"],
    title:
      "H1 harness ls (from vibestd): one entry per harness, a missing CLI says so; H2 harness models: a non-empty list for each installed harness; H3 doctor: grouped, one line per harness for vibest (binary, plugin, models) and one for herdr seeing its state, then a verdict",
    run: async (w) => {
      const all = await listed(w)
      expect(
        HARNESSES.every((h) => all.some((e) => e.harness === h)) && all.length === HARNESSES.length,
        `entries: ${JSON.stringify(all)}`,
      )

      for (const e of all) {
        const onPath = Bun.which(e.binary) !== null
        expect(!e.available || onPath, `${e.harness}: available but not on PATH`)
        expect(e.available === (e.error === null), `${e.harness}: available ${e.available}, error ${e.error}`)

        if (!onPath) expect(!!e.error?.includes("not on PATH"), `${e.harness}: missing without saying why`)
      }

      const installed = all.filter((e) => e.available).map((e) => e.harness)
      expect(installed.length > 0, "H2: no harness CLI on PATH")

      for (const h of installed) {
        const r = await w.json<Models>(["harness", "models", h], { timeoutMs: 120_000, unlogged: true })
        expect(
          r.models.length > 0 &&
            r.models.every((m) => m.harness === h) &&
            r.harnesses.length === 1 &&
            r.harnesses[0]!.problem === null &&
            r.harnesses[0]!.listedAt! > 0,
          `${h}: ${r.models.length} models, ${JSON.stringify(r.harnesses)}`,
        )
      }

      const out = await w.ok(["doctor"], { timeoutMs: 120_000 })

      for (const h of HARNESSES) {
        expect(new RegExp(`^  [✓✗] ${h} +\\d+ models|^  ✗ ${h} `, "m").test(out), `no agent line for ${h}:\n${out}`)
        const vibestCanStartIt = new RegExp(`^  ✓ ${h} +\\d+ models`, "m").test(out)

        if (vibestCanStartIt)
          expect(
            new RegExp(`^  [✓✗] ${h} +herdr can(not)? see its state`, "m").test(out),
            `no herdr line for ${h}:\n${out}`,
          )
      }

      expect(
        /^Runtime: herdr .*\(where agents run\)$/m.test(out) &&
          /^(Ready\.|\d+ problems?(?:; run the fix lines above)?\.)$/m.test(out),
        `no herdr runtime section or verdict:\n${out}`,
      )
    },
  },
]

export default checks
