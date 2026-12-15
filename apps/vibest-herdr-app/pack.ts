// The release asset: bun pack.ts <version> <outdir> builds dist/ and writes <outdir>/vibest-herdr-app-<version>.tar.gz,
// which `vibest herdr-app install` and `vibest upgrade` download for that version.
import path from "node:path"

import "./build.ts"

const [version, outdir] = process.argv.slice(2)

if (version === undefined || outdir === undefined) {
  console.error("usage: bun pack.ts <version> <outdir>")
  process.exit(1)
}

const tar = Bun.spawnSync(
  [
    "tar",
    "-czf",
    path.resolve(outdir, `vibest-herdr-app-${version}.tar.gz`),
    "-C",
    path.join(import.meta.dir, "dist"),
    "keys.json",
    "layouts",
    "mods",
    "themes",
  ],
  { stdio: ["inherit", "inherit", "inherit"] },
)

process.exit(tar.exitCode)
