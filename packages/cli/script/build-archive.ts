import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { findTarget, PLATFORM_TARGETS } from "../src/platform-target.ts"
import { buildBinaries, buildRustEntrypoint } from "./build.ts"

const app = path.dirname(import.meta.dir)
const [targetId, outdir = path.join(app, "dist/release")] = process.argv.slice(2)
const target = targetId ? findTarget(targetId) : undefined

if (!target) {
  console.error(`usage: bun script/build-archive.ts <${PLATFORM_TARGETS.map((t) => t.id).join("|")}> [outdir]`)
  process.exit(1)
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-archive-"))

try {
  const cliPath = path.join(stage, "libexec/vibest-cli")
  const binPath = path.join(stage, "bin/vibest")
  const exitCode = await buildBinaries([{ outfile: cliPath, target: target.bunTarget }])

  if (exitCode !== 0) process.exit(exitCode)
  fs.chmodSync(cliPath, 0o755)

  const rustCode = buildRustEntrypoint(binPath, target)

  if (rustCode !== 0) process.exit(rustCode)
  fs.mkdirSync(outdir, { recursive: true })

  const tar = Bun.spawnSync(
    ["tar", "-czf", path.resolve(outdir, `vibest-${target.id}.tar.gz`), "-C", stage, "bin", "libexec"],
    {
      cwd: app,
      stdio: ["inherit", "inherit", "inherit"],
    },
  )

  if (tar.exitCode !== 0) process.exit(tar.exitCode)
} finally {
  fs.rmSync(stage, { recursive: true, force: true })
}
