import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { buildBinaries, buildGoEntrypoint } from "./build.ts"
import { assertNativeTarget, findTarget, PLATFORM_TARGETS } from "./platform-target.ts"

const app = path.dirname(import.meta.dir)
const [targetId, outdir = path.join(app, "dist/release")] = process.argv.slice(2)
const target = targetId ? findTarget(targetId) : undefined

if (!target) {
  console.error(`usage: bun script/build-archive.ts <${PLATFORM_TARGETS.map((t) => t.id).join("|")}> [outdir]`)
  process.exit(1)
}

assertNativeTarget(target)

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-archive-"))

try {
  const cliPath = path.join(stage, "libexec/vibestd")
  const binPath = path.join(stage, "bin/vibest")
  const exitCode = await buildBinaries([{ outfile: cliPath, target: target.bunTarget }])

  if (exitCode !== 0) process.exit(exitCode)
  fs.chmodSync(cliPath, 0o755)

  const goCode = buildGoEntrypoint(binPath, target)

  if (goCode !== 0) process.exit(goCode)
  fs.mkdirSync(outdir, { recursive: true })

  const tar = Bun.spawnSync(
    ["tar", "-czf", path.resolve(outdir, `vibest-${target.id}.tar.gz`), "-C", stage, "bin", "libexec"],
    {
      cwd: app,
      stdio: ["inherit", "inherit", "inherit"],
    },
  )

  if (tar.exitCode !== 0) process.exit(tar.exitCode ?? 1)
} finally {
  fs.rmSync(stage, { recursive: true, force: true })
}
