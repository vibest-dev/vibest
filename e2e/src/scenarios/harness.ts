import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { entryModel } from "../fake-model.ts"
import { type HarnessInfo, type HarnessModel, usable, whyNot } from "../harness-info.ts"
import { expect, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"

const HARNESSES = [
  "claude",
  "pi",
  "agy",
  "grok",
  "opencode",
  "copilot",
  "codex",
  "qwen",
  "kimi",
  "omp",
  "vibe",
] as const

const listed = (w: World) =>
  w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { timeoutMs: 120_000 }).then((l) => l.data)

const checks: ReadonlyArray<Check> = [
  {
    id: "H8",
    title:
      "agy, grok and opencode are loaded by default: with no plugin configured, `harness ls` lists agy, grok and opencode; on a PATH and a login shell without their binaries vibestd starts, their plugins are active, and each is listed unavailable saying it is not on PATH",
    run: async (w) => {
      const all = await listed(w)
      expect(
        ["agy", "grok", "opencode"].every((h) => all.some((e) => e.harnessId === h)),
        `entries: ${JSON.stringify(all)}`,
      )
      await w.stopServer()
      const bin = path.join(w.root, "no-harness-bin")
      await fs.mkdir(bin, { recursive: true })
      const node = Bun.which("node")

      if (node !== null) await fs.symlink(node, path.join(bin, "node"))
      const loginShell = path.join(w.root, "no-harness-login-shell")
      await fs.writeFile(loginShell, "#!/bin/sh\nexec env\n", { mode: 0o755 })
      const env = { PATH: bin + ":/usr/bin:/bin", SHELL: loginShell }

      try {
        const plugins = await w.activePlugins({ env })
        expect(
          ["vibest.harness-agy", "vibest.harness-grok", "vibest.harness-opencode"].every((id) => plugins.includes(id)),
          `plugins: ${JSON.stringify(plugins)}`,
        )

        const missing = (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { env, timeoutMs: 120_000 }))
          .data

        for (const id of ["agy", "grok", "opencode"]) {
          const entry = missing.find((e) => e.harnessId === id)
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
      "H1 harness ls (from vibestd): one entry per harness, a missing CLI says so; H2 harness models: a non-empty list for each installed harness; harness setup pi answers (pi needs none); H3 doctor: grouped, one line per harness for vibest (binary, plugin, models) and one for herdr seeing its state, then a verdict",
    run: async (w) => {
      const model = entryModel()

      try {
        await piShadow(w.config.pi, w.profile, { fake: { baseUrl: model.url } })
        const all = await listed(w)
        expect(
          HARNESSES.every((h) => all.some((e) => e.harnessId === h)) && all.length === HARNESSES.length,
          `entries: ${JSON.stringify(all)}`,
        )

        for (const e of all) {
          const onPath = Bun.which(e.binary) !== null
          expect(!usable(e) || onPath, `${e.harnessId}: available but not on PATH`)

          if (!onPath)
            expect(
              e.status.type === "missing" && !!whyNot(e)?.includes("not on PATH"),
              `${e.harnessId}: missing without saying why`,
            )
        }

        const installed = all.filter(usable).map((e) => e.harnessId)
        expect(installed.length > 0, "H2: no harness CLI on PATH")

        for (const h of installed.filter((id) => id !== "qwen")) {
          const r = (
            await w.json<{ data: Array<HarnessModel> }>(["harness", "models", h], {
              timeoutMs: 120_000,
              unlogged: true,
            })
          ).data

          const info = (await listed(w)).find((e) => e.harnessId === h)
          expect(
            r.length > 0 && r.every((m) => m.modelId !== "" && !("harness" in m)),
            `${h}: ${JSON.stringify(r).slice(0, 300)}`,
          )

          if (h === "pi")
            expect(
              r.some((m) => m.provider === "fake" && m.modelId === "m" && m.default),
              `pi models lack fake/m default: ${JSON.stringify(r).slice(0, 300)}`,
            )
          expect(
            info?.listing.type === "listed" && info.listing.listedAt > 0,
            `${h}: listing ${JSON.stringify(info?.listing)}`,
          )
        }

        const setup = await w.vibest(["harness", "setup", "pi"])
        expect(
          setup.code === 0 && !setup.stderr.includes("HarnessNotFound"),
          `harness setup pi reaches /api/experimental/harness/pi/setup: ${setup.code} ${setup.stderr}`,
        )

        const out = (await w.vibest(["doctor"], { timeoutMs: 120_000 })).stdout
        const herdr = /^- herdr [^\n]*$/m.exec(out)?.[0] ?? ""

        for (const h of HARNESSES) {
          expect(new RegExp(`^- ${h}: `, "m").test(out), `no agent line for ${h}:\n${out}`)
          const vibestCanStartIt = new RegExp(`^- ${h}: ready \\(`, "m").test(out)

          if (vibestCanStartIt)
            expect(new RegExp(`state hooks: [^\\n]*\\b${h}\\b`).test(herdr), `no herdr hook for ${h}:\n${out}`)
        }

        expect(
          herdr !== "" && /\n(✔ No issues found\.|✘ \d+ issues?: .+\.)\n?$/.test(out),
          `no herdr runtime line or verdict:\n${out}`,
        )
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
