import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { type HarnessInfo, type HarnessModel, usable, whyNot } from "../harness-info.ts"
import { expect, type World } from "../world.ts"

const HARNESSES = ["claude", "pi", "agy", "grok", "opencode"] as const

const listed = async (w: World) =>
  (await w.json<{ data: Array<HarnessInfo> }>(["api", "harness.list"], { timeoutMs: 120_000 })).data

const checks: ReadonlyArray<Check> = [
  {
    id: "H8",
    title:
      "agy, grok and opencode are loaded by default: with no plugin configured, `vibest api harness.list` lists agy, grok and opencode; on a PATH without their binaries vibestd starts, their plugins are active, and each is listed unavailable saying it is not on PATH",
    run: async (w) => {
      const all = await listed(w)
      expect(
        ["agy", "grok", "opencode"].every((h) => all.some((e) => e.id === h)),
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

        const { data: missing } = await w.json<{ data: Array<HarnessInfo> }>(["api", "harness.list"], {
          env,
          timeoutMs: 120_000,
        })

        for (const id of ["agy", "grok", "opencode"]) {
          const entry = missing.find((e) => e.id === id)
          expect(
            entry?.status.type === "missing" && !!whyNot(entry)?.includes("not on PATH"),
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
      "H1 harness.list (from vibestd): one entry per harness, a missing CLI says so; H2 harness.models: a non-empty list for each installed harness; harness setup pi answers (pi needs none); H3 doctor: grouped, one line per harness for vibest (binary, plugin, models) and one for herdr seeing its state, then a verdict",
    run: async (w) => {
      const all = await listed(w)
      expect(
        HARNESSES.every((h) => all.some((e) => e.id === h)) && all.length === HARNESSES.length,
        `entries: ${JSON.stringify(all)}`,
      )

      for (const e of all) {
        const onPath = Bun.which(e.binary) !== null
        expect(!usable(e) || onPath, `${e.id}: available but not on PATH`)

        if (!onPath)
          expect(
            e.status.type === "missing" && !!whyNot(e)?.includes("not on PATH"),
            `${e.id}: missing without saying why`,
          )
      }

      const installed = all.filter(usable).map((e) => e.id)
      expect(installed.length > 0, "H2: no harness CLI on PATH")

      for (const h of installed) {
        const { data: r } = await w.json<{ data: Array<HarnessModel> }>(["api", "harness.models", "--harness", h], {
          timeoutMs: 120_000,
          unlogged: true,
        })

        const info = (await listed(w)).find((e) => e.id === h)
        expect(
          r.length > 0 && r.every((m) => m.id !== "" && !("harness" in m)),
          `${h}: ${JSON.stringify(r).slice(0, 300)}`,
        )
        expect(
          info?.listing.type === "listed" && info.listing.listedAt > 0,
          `${h}: listing ${JSON.stringify(info?.listing)}`,
        )
      }

      const setup = await w.vibest(["harness", "setup", "pi"])
      expect(
        setup.code === 0 && !setup.stderr.includes("HarnessNotFound"),
        `harness setup pi reaches /api/harness/setup, not /api/harness/{harness}: ${setup.code} ${setup.stderr}`,
      )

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
