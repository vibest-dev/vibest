#!/usr/bin/env bun
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import util from "node:util"

import { checkFile, inventory, library, manifest } from "./library.ts"

const { values } = util.parseArgs({ options: { packs: { type: "string", default: "dist/npm" } } })
const destination = path.resolve(values.packs)

if (destination === path.resolve(library) || destination.startsWith(path.resolve(library) + path.sep))
  throw new Error("Tarballs must be outside the library build directory")

if (destination === path.resolve("dist/npm")) fs.rmSync(destination, { recursive: true, force: true })

const files: ReadonlyArray<string> = JSON.parse(fs.readFileSync(inventory, "utf8"))
const staging = fs.mkdtempSync(path.resolve("dist/.pack-"))

try {
  for (const file of files) {
    checkFile(file)
    const target = path.join(staging, "dist", file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(library, file), target)
  }

  for (const target of Object.values(manifest.publishConfig.exports["."])) fs.accessSync(path.join(staging, target))

  const workspace = path.dirname(childProcess.execFileSync("pnpm", ["root", "-w"], { encoding: "utf8" }).trim())

  for (const file of manifest.files) {
    if (file === "dist") continue
    fs.copyFileSync(file === "NOTICE" ? path.join(workspace, file) : file, path.join(staging, file))
  }

  fs.writeFileSync(
    path.join(staging, "package.json"),
    JSON.stringify({ ...manifest, scripts: undefined, devDependencies: undefined }),
  )
  childProcess.execFileSync("pnpm", ["pack", staging, "--pack-destination", staging], { stdio: "inherit" })
  const archives = fs.readdirSync(staging).filter((file) => file.endsWith(".tgz"))

  if (archives.length !== 1) throw new Error("Expected one npm tarball")
  fs.mkdirSync(destination, { recursive: true })
  fs.renameSync(path.join(staging, archives[0]!), path.join(destination, archives[0]!))
} finally {
  fs.rmSync(staging, { recursive: true, force: true })
}
