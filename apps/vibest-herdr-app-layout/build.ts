import fs from "node:fs/promises"
import path from "node:path"

import { THINGS } from "./src/shared/icons.ts"

const root = import.meta.dir
const src = path.join(root, "src")
const dist = path.join(root, "dist")
const icons = path.resolve(root, "../../packages/ui/icons")

const ABSENT_IN_HERDR_APP =
  /(?<![\w$.])(?:Intl|structuredClone|(?:set|clear)(?:Timeout|Interval)|Text(?:En|De)coder|Abort(?:Controller|Signal))\b/g

export const build = async (version?: string): Promise<void> => {
  await fs.rm(dist, { recursive: true, force: true })

  await fs.cp(path.join(src, "layouts"), path.join(dist, "layouts"), { recursive: true })

  await fs.cp(path.join(src, "themes"), path.join(dist, "themes"), { recursive: true })

  await fs.copyFile(path.join(src, "keys.json"), path.join(dist, "keys.json"))

  for await (const entry of new Bun.Glob("mods/*/index.ts").scan(src)) {
    const mod = path.dirname(entry)

    const result = await Bun.build({
      entrypoints: [path.join(src, entry)],
      outdir: path.join(dist, mod),
      naming: "main.js",
      format: "esm",
      target: "node",
      external: ["gpui-kit", "gpui-base", "herdr", "websocket"],
      define: version === undefined ? {} : { VIBEST_VERSION: JSON.stringify(version) },
    })

    if (!result.success) {
      for (const log of result.logs) console.error(log)
      process.exit(1)
    }

    const code = await fs.readFile(path.join(dist, mod, "main.js"), "utf8")
    const absent = new Set(code.match(ABSENT_IN_HERDR_APP))

    if (absent.size > 0) {
      console.error(
        `${mod} uses ${[...absent].join(", ")}, which herdr-app's JavaScript does not have. Do without it, or read it as globalThis.<name>?. and handle its absence.`,
      )
      process.exit(1)
    }

    for (const file of ["mod.json", ...new Bun.Glob("*.svg").scanSync(path.join(src, mod))]) {
      await fs.copyFile(path.join(src, mod, file), path.join(dist, mod, file))
    }
  }

  const sidebarDist = path.join(dist, "mods/vibest-sidebar")

  for (const file of ["LICENSES.md", ...new Bun.Glob("LICENSE-*.txt").scanSync(icons)]) {
    await fs.copyFile(path.join(icons, file), path.join(sidebarDist, file))
  }

  for (const file of new Bun.Glob("*.svg").scanSync(path.join(icons, "lines"))) {
    await fs.copyFile(path.join(icons, "lines", file), path.join(sidebarDist, file))
  }

  await fs.mkdir(path.join(sidebarDist, "marks"), { recursive: true })
  await fs.mkdir(path.join(sidebarDist, "programs"), { recursive: true })

  for (const mark of new Set(Object.values(THINGS).map((thing) => thing.mark))) {
    await fs.copyFile(path.join(icons, mark), path.join(sidebarDist, mark))
  }
}

if (import.meta.main) await build()
