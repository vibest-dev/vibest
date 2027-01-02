import fs from "node:fs"
import path from "node:path"

import pkg from "../package.json" with { type: "json" }
import { skillFiles } from "./skill-files.ts"

const app = path.dirname(import.meta.dir)
const outdir = path.resolve(process.argv[2] ?? path.join(app, "dist", "harnesses"))
const skills = skillFiles()
const names = new Set(skills.flatMap(({ rel }) => /^([^/]+)\/SKILL\.md$/.exec(rel)?.[1] ?? []))

if (names.size === 0) throw new Error("no skills in skills/")

fs.rmSync(outdir, { recursive: true, force: true })

for (const harness of [
  "pi",
  "omp",
  "claude",
  "codex",
  "kimi",
  "agy",
  "grok",
  "opencode",
  "copilot",
  "kilo",
  "qwen",
  "vibe",
]) {
  const source = harness === "omp" ? "pi" : harness
  const dir = path.join(app, "node_modules/@vibest", `harness-${source}`)

  const { exitCode } = Bun.spawnSync(
    [process.execPath, path.join(dir, "script/build.ts"), path.join(outdir, harness), pkg.version, harness],
    { cwd: dir, stdio: ["inherit", "inherit", "inherit"] },
  )

  if (exitCode !== 0) process.exit(exitCode ?? 1)

  if (harness === "grok" || harness === "codex" || harness === "kimi" || harness === "qwen" || harness === "vibe")
    continue
  const skillsOut = path.join(outdir, harness, harness === "agy" ? "vibest/skills" : "skills")

  for (const { rel, file } of skills) {
    if (!names.has(rel.split("/")[0]!)) continue
    fs.mkdirSync(path.dirname(path.join(skillsOut, rel)), { recursive: true })
    fs.copyFileSync(file, path.join(skillsOut, rel))
  }
}
