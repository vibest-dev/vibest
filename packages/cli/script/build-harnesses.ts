import fs from "node:fs"
import path from "node:path"

import { skillFiles } from "./skill-files.ts"

const app = path.dirname(import.meta.dir)
const outdir = path.resolve(process.argv[2] ?? path.join(app, "dist", "harnesses"))
const skills = skillFiles()
const names = new Set(skills.flatMap(({ rel }) => /^([^/]+)\/SKILL\.md$/.exec(rel)?.[1] ?? []))

if (names.size === 0) throw new Error("no skills in skills/")

fs.rmSync(outdir, { recursive: true, force: true })

for (const harness of ["pi", "claude", "agy", "grok", "opencode"]) {
  const { exitCode } = Bun.spawnSync(
    ["pnpm", `--filter=@vibest/harness-${harness}`, "--fail-if-no-match", "run", "build", path.join(outdir, harness)],
    { cwd: app, stdio: ["inherit", "inherit", "inherit"] },
  )

  if (exitCode !== 0) process.exit(exitCode)

  if (harness === "grok") continue
  const skillsOut = path.join(outdir, harness, harness === "agy" ? "vibest/skills" : "skills")

  for (const { rel, file } of skills) {
    if (!names.has(rel.split("/")[0]!)) continue
    fs.mkdirSync(path.dirname(path.join(skillsOut, rel)), { recursive: true })
    fs.copyFileSync(file, path.join(skillsOut, rel))
  }
}
