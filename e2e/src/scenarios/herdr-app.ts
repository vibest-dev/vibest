import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { buildVersion, expect } from "../world.ts"
import { installSh, out, workDir } from "./update.ts"

const checks: Array<Check> = [
  {
    id: "U22",
    title:
      "the release asset vibest-herdr-app-mod-<version>.tar.gz holds vibest's mods, layout, themes and keys.json, and its sidebar carries the mods-need-updating note with the update prompt naming the asset and SHA256SUMS",
    run: async (w) => {
      const root = await workDir(w, "u22-pack")
      const asset = path.join(root, `vibest-herdr-app-mod-${buildVersion}.tar.gz`)
      const packer = path.join(path.dirname(installSh), "../../apps/vibest-herdr-app-mod/pack.ts")
      const packed = await w.run(root, [process.execPath, packer, buildVersion, root], { timeoutMs: 120_000 })

      expect(packed.code === 0, `pack.ts exited ${packed.code}: ${out(packed)}`)
      const listed = await w.run(root, ["tar", "-tzf", asset])
      const names = listed.stdout.split("\n")

      for (const name of [
        "keys.json",
        "layouts/vibest.json",
        "themes/vibest-dark.json",
        "mods/vibest-sidebar/main.js",
      ]) {
        expect(names.includes(name), `${asset} lacks ${name}: ${names.join(" ")}`)
      }

      const unpacked = path.join(root, "unpacked")

      await fs.mkdir(unpacked)
      const extracted = await w.run(root, ["tar", "-xzf", asset, "-C", unpacked])

      expect(extracted.code === 0, `tar -x exited ${extracted.code}: ${out(extracted)}`)
      const sidebar = await fs.readFile(path.join(unpacked, "mods", "vibest-sidebar", "main.js"), "utf8")

      for (const text of [
        "The vibest mods need updating to match vibest",
        "Update mods",
        "vibest-herdr-app-mod-<version>.tar.gz",
        "SHA256SUMS",
      ]) {
        expect(sidebar.includes(text), `the packed sidebar does not carry "${text}"`)
      }
    },
  },
]

export default { source: import.meta.filename, checks }
