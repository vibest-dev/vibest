import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import pkg from "../package.json" with { type: "json" }
import { buildBinaries, buildGoEntrypoint } from "./build.ts"
import { assertNativeTarget, detectPlatformTarget, findTarget, PLATFORM_TARGETS } from "./platform-target.ts"

const cliDir = path.dirname(import.meta.dir)

const { values } = util.parseArgs({
  args: process.argv.slice(2),
  options: {
    "no-wrapper": { type: "boolean", default: false },
    packs: { type: "string", default: "dist/npm" },
    archives: { type: "string" },
    "prebuilt-vibestd": { type: "string" },
    target: { type: "string" },
  },
})

const packsDir = path.resolve(cliDir, values.packs)
const archivesDir = values.archives ? path.resolve(cliDir, values.archives) : undefined
const prebuiltVibestd = values["prebuilt-vibestd"] ? path.resolve(cliDir, values["prebuilt-vibestd"]) : undefined
const targetId = values.target ?? detectPlatformTarget()
const target = findTarget(targetId)

if (!target) {
  console.error(`pack: unknown target ${targetId}; valid targets: ${PLATFORM_TARGETS.map((t) => t.id).join(", ")}`)
  process.exit(1)
}

if (prebuiltVibestd === undefined) assertNativeTarget(target)
else if (!fs.existsSync(prebuiltVibestd)) {
  console.error(`pack: prebuilt vibestd not found at ${prebuiltVibestd}`)
  process.exit(1)
}

const run = (argv: ReadonlyArray<string>, cwd: string) => {
  const res = Bun.spawnSync([...argv], { cwd, stdio: ["inherit", "inherit", "inherit"] })

  if (res.exitCode !== 0) process.exit(res.exitCode ?? 1)
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-pack-"))

try {
  fs.mkdirSync(packsDir, { recursive: true })

  if (archivesDir) fs.mkdirSync(archivesDir, { recursive: true })

  const pkgDir = path.join(stage, `cli-${target.id}`)
  const cliPath = path.join(pkgDir, "libexec", "vibestd")
  const binPath = path.join(pkgDir, "bin", "vibest")

  if (prebuiltVibestd !== undefined) {
    fs.mkdirSync(path.dirname(cliPath), { recursive: true })
    fs.copyFileSync(prebuiltVibestd, cliPath)
  } else {
    const buildCode = await buildBinaries([{ outfile: cliPath, target: target.bunTarget }])

    if (buildCode !== 0) process.exit(buildCode)
  }

  fs.chmodSync(cliPath, 0o755)

  const goCode = buildGoEntrypoint(binPath, target)

  if (goCode !== 0) process.exit(goCode)

  const licensePath = path.join(cliDir, "LICENSE")
  const noticePath = path.join(cliDir, "..", "..", "NOTICE")
  fs.copyFileSync(licensePath, path.join(pkgDir, "LICENSE"))
  fs.copyFileSync(noticePath, path.join(pkgDir, "NOTICE"))

  const manifest = {
    name: `@vibest/cli-${target.id}`,
    version: pkg.version,
    description: `Compiled vibest binary for ${target.id}.`,
    license: pkg.license,
    repository: { type: "git", url: "git+https://github.com/vibest-dev/vibest.git" },
    os: [target.os],
    cpu: [target.cpu],
    ...(target.libc ? { libc: [target.libc] } : undefined),
    files: ["bin", "libexec", "LICENSE", "NOTICE"],
    publishConfig: { access: "public" },
  }

  fs.writeFileSync(path.join(pkgDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  run(["pnpm", "--dir", pkgDir, "pack", "--pack-destination", packsDir], cliDir)

  if (archivesDir) {
    const out = path.join(archivesDir, `vibest-${target.id}.tar.gz`)
    fs.rmSync(out, { force: true })
    run(["tar", "-czf", out, "-C", pkgDir, "bin", "libexec"], pkgDir)
  }

  if (!values["no-wrapper"]) {
    const wrapperDir = path.join(stage, "cli")
    fs.mkdirSync(path.join(wrapperDir, "bin"), { recursive: true })
    fs.copyFileSync(path.join(cliDir, "bin", "vibest"), path.join(wrapperDir, "bin", "vibest"))
    fs.chmodSync(path.join(wrapperDir, "bin", "vibest"), 0o755)
    fs.copyFileSync(licensePath, path.join(wrapperDir, "LICENSE"))
    fs.copyFileSync(noticePath, path.join(wrapperDir, "NOTICE"))

    const readme = fs.readFileSync(path.join(cliDir, "..", "..", "README.md"), "utf8")
    const relativeLink = /\]\((?!https?:|#)/g
    const relativeImage = /(<img src|srcset)="(?!https?:)/g
    fs.writeFileSync(
      path.join(wrapperDir, "README.md"),
      readme
        .replace(relativeLink, "](https://github.com/vibest-dev/vibest/blob/main/")
        .replace(relativeImage, '$1="https://raw.githubusercontent.com/vibest-dev/vibest/main/'),
    )

    const optionalDependencies = Object.fromEntries(PLATFORM_TARGETS.map((t) => [`@vibest/cli-${t.id}`, pkg.version]))

    const wrapperManifest = {
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      license: pkg.license,
      repository: pkg.repository,
      bin: { vibest: "./bin/vibest" },
      files: ["bin", "README.md", "LICENSE", "NOTICE"],
      type: "module",
      exports: { "./package.json": "./package.json" },
      publishConfig: { access: "public" },
      os: ["darwin", "linux"],
      cpu: ["arm64", "x64"],
      optionalDependencies,
    }

    fs.writeFileSync(path.join(wrapperDir, "package.json"), `${JSON.stringify(wrapperManifest, null, 2)}\n`)
    run(["pnpm", "--dir", wrapperDir, "pack", "--pack-destination", packsDir], cliDir)
  }
} finally {
  fs.rmSync(stage, { recursive: true, force: true })
}
