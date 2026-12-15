import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { buildVersion, expect } from "../world.ts"
import { downloadPath, installSh, out, serve, sha256, thisInstall, workDir } from "./update.ts"

const checks: Array<Check> = [
  {
    id: "U22",
    title:
      "vibest herdr-app install installs this version's herdr-app mods from its release into the herdr-app home: refused while that home does not exist; a mod the person edited is kept as <name>-edited beside the new copy, vibest's keys join the person's, and settings.json is untouched",
    run: async (w) => {
      const root = await workDir(w, "u22-install")
      const asset = `vibest-herdr-app-${buildVersion}.tar.gz`
      const packer = path.join(path.dirname(installSh), "../../apps/vibest-herdr-app/pack.ts")
      const packed = await w.run(root, ["bun", packer, buildVersion, root], { timeoutMs: 120_000 })

      expect(packed.code === 0, `pack.ts exited ${packed.code}: ${out(packed)}`)
      const tarball = path.join(root, asset)
      const sums = `${await sha256(tarball)}  ${asset}\n`

      const release = serve(
        new Map([
          [downloadPath(buildVersion, asset), () => new Response(Bun.file(tarball))],
          [downloadPath(buildVersion, "SHA256SUMS"), () => new Response(sums)],
        ]),
      )

      try {
        const install = await thisInstall(w, root, `${release.url}/releases`)
        const home = path.join(root, "herdr-app")
        const env = { HERDR_APP_HOME: home }
        const refused = await install.vibest(["herdr-app", "install"], env)
        expect(
          refused.code === 1 && out(refused).includes(`HerdrAppNotFound: there is no herdr-app home at ${home}`),
          `vibest herdr-app install without a home exited ${refused.code}: ${out(refused)}`,
        )

        const settings = '{"theme":"mine"}\n'
        await fs.mkdir(home)
        await fs.writeFile(path.join(home, "settings.json"), settings)
        await fs.writeFile(path.join(home, "keys.json"), '{"global":{"ctrl-tab":"tab.next"}}\n')
        const first = await install.vibest(["herdr-app", "install"], env)
        expect(first.code === 0, `vibest herdr-app install exited ${first.code}: ${out(first)}`)
        const sidebar = path.join(home, "mods", "vibest-sidebar", "main.js")
        const shipped = await fs.readFile(sidebar, "utf8")
        const keys = JSON.parse(await fs.readFile(path.join(home, "keys.json"), "utf8"))
        expect(
          keys.global["ctrl-tab"] === "tab.next" && keys["layout:vibest"]["ctrl-tab"] === "vibest-sidebar.switch",
          `keys.json after the install: ${JSON.stringify(keys)}`,
        )

        await fs.writeFile(sidebar, `${shipped}\n// mine\n`)
        const second = await install.vibest(["herdr-app", "install"], env)
        const said = out(second)
        expect(
          second.code === 0 && said.includes(`it is kept as ${path.join(home, "mods", "vibest-sidebar-edited")}`),
          `vibest herdr-app install over an edited mod exited ${second.code}: ${said}`,
        )
        expect(
          (await fs.readFile(sidebar, "utf8")) === shipped &&
            (await fs.readFile(path.join(home, "mods", "vibest-sidebar-edited", "main.js"), "utf8")) ===
              `${shipped}\n// mine\n`,
          "the edited mod was not kept as vibest-sidebar-edited beside the new copy",
        )
        expect((await fs.readFile(path.join(home, "settings.json"), "utf8")) === settings, "settings.json was changed")
      } finally {
        await release.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
