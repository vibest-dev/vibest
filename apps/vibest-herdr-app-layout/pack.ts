import path from "node:path"

import { build } from "./build.ts"

const [version, outdir] = process.argv.slice(2)

if (version === undefined || outdir === undefined) {
  console.error("usage: bun pack.ts <version> <outdir>")
  process.exit(1)
}

await build(version)

const tar = Bun.spawnSync(
  [
    "tar",
    "-czf",
    path.resolve(outdir, `vibest-herdr-app-layout-${version}.tar.gz`),
    "-C",
    path.join(import.meta.dir, "dist"),
    "keys.json",
    "layouts",
    "mods",
    "themes",
  ],
  { stdio: ["inherit", "inherit", "inherit"] },
)

process.exit(tar.exitCode ?? 1)
