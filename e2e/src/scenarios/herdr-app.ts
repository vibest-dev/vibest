import fs from "node:fs/promises"
import path from "node:path"

import {
  type UpdateHost,
  updateMods,
} from "../../../apps/vibest-herdr-app-layout/src/mods/vibest-sidebar-footer/update-mods.ts"
import type { Check } from "../check.ts"
import { buildVersion, expect, type World } from "../world.ts"
import { installSh, out, workDir } from "./update.ts"

const filesHost = (w: World, cwd: string, home: string): UpdateHost => ({
  exec: async (command, args, options) => {
    const ran = await w.run(cwd, [command, ...args], { timeoutMs: options?.timeout ?? 30_000 })

    return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
  },
  readTextFile: (file) => fs.readFile(file, "utf8").catch((): null => null),
  writeTextFile: async (file, text) => {
    await fs.writeFile(file, text)

    return null
  },
  appHome: () => home,
})

const checks: Array<Check> = [
  {
    id: "U22",
    title:
      "the release asset vibest-herdr-app-layout-<version>.tar.gz holds vibest's mods, layout, themes and keys.json and carries its version, and the sidebar's update installs it from a release folder: checksum checked, vibest items replaced whole, dropped ones deleted, keys merged keeping the person's, settings.json untouched",
    run: async (w) => {
      const root = await workDir(w, "u22-pack")
      const release = path.join(root, `v${buildVersion}`)
      const name = `vibest-herdr-app-layout-${buildVersion}.tar.gz`
      const packer = path.join(path.dirname(installSh), "../../apps/vibest-herdr-app-layout/pack.ts")

      await fs.mkdir(release)
      const packed = await w.run(root, [process.execPath, packer, buildVersion, release], { timeoutMs: 120_000 })

      expect(packed.code === 0, `pack.ts exited ${packed.code}: ${out(packed)}`)
      const listed = await w.run(root, ["tar", "-tzf", path.join(release, name)])
      const names = listed.stdout.split("\n")

      for (const item of [
        "keys.json",
        "layouts/vibest.json",
        "themes/vibest-dark.json",
        "mods/vibest-sidebar/main.js",
      ]) {
        expect(names.includes(item), `${name} lacks ${item}: ${names.join(" ")}`)
      }

      const sum = await w.run(release, ["shasum", "-a", "256", name])

      await fs.writeFile(path.join(release, "SHA256SUMS"), sum.stdout)
      const home = path.join(root, "home")

      await fs.mkdir(path.join(home, "mods", "vibest-gone"), { recursive: true })
      await fs.mkdir(path.join(home, "mods", "mine"), { recursive: true })
      await fs.mkdir(path.join(home, "mods", "vibest-sidebar"), { recursive: true })
      await fs.writeFile(path.join(home, "mods", "vibest-sidebar", "stale.js"), "old")
      await fs.writeFile(path.join(home, "settings.json"), '{"theme":"mine"}')
      await fs.writeFile(
        path.join(home, "keys.json"),
        JSON.stringify({ "layout:vibest": { "ctrl-tab": "mine.switch" } }),
      )

      const result = await updateMods(filesHost(w, root, home), buildVersion, `file://${root}`)

      expect(result.step === "done", `the update failed: ${result.error}`)
      const mods = await fs.readdir(path.join(home, "mods"))
      const sidebar = await fs.readdir(path.join(home, "mods", "vibest-sidebar"))
      const footer = await fs.readFile(path.join(home, "mods", "vibest-sidebar-footer", "main.js"), "utf8")
      const keys = JSON.parse(await fs.readFile(path.join(home, "keys.json"), "utf8"))

      expect(!mods.includes("vibest-gone") && mods.includes("mine"), `mods after the update: ${mods.join(" ")}`)
      expect(sidebar.includes("main.js") && !sidebar.includes("stale.js"), `the sidebar mod holds ${sidebar.join(" ")}`)
      expect(footer.includes(`"${buildVersion}"`), `the installed layout does not carry its version ${buildVersion}`)
      expect(
        (await fs.readFile(path.join(home, "settings.json"), "utf8")) === '{"theme":"mine"}',
        "settings.json changed",
      )
      expect(
        keys["layout:vibest"]["ctrl-tab"] === "mine.switch" && keys["layout:vibest"]["cmd-t"] === "vibest-topbar.new",
        `keys.json after the update: ${JSON.stringify(keys)}`,
      )
      await fs.writeFile(path.join(release, "SHA256SUMS"), `${"0".repeat(64)}  ${name}\n`)
      const refused = await updateMods(filesHost(w, root, home), buildVersion, `file://${root}`)

      expect(refused.error === "the checksum does not match", `a wrong checksum gave ${refused.step}: ${refused.error}`)

      const missing = await updateMods(filesHost(w, root, home), buildVersion, `file://${path.join(root, "none")}`)

      expect(missing.error === "the download failed", `a missing release gave ${missing.step}: ${missing.error}`)
    },
  },
]

export default { source: import.meta.filename, checks }
