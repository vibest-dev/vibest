#!/usr/bin/env bun
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { checkFile, inventory, library } from "./library.ts"

fs.rmSync(library, { recursive: true, force: true })

childProcess.execFileSync("tsrs", ["-p", "tsconfig.build.json"], { stdio: "inherit" })

const files: Array<string> = []

for (const entry of fs.readdirSync(library, { recursive: true, withFileTypes: true })) {
  if (entry.isDirectory()) continue
  const target = path.join(entry.parentPath, entry.name)
  const file = path.relative(library, target)
  checkFile(file)
  files.push(file)

  if (file.endsWith(".d.ts")) {
    const text = fs.readFileSync(target, "utf8")
    const normalized = text.replace(/(["'])(\.\.?\/[^"']+?)\.ts\1/g, "$1$2.js$1")

    if (normalized !== text) fs.writeFileSync(target, normalized)
  }
}

fs.writeFileSync(inventory, JSON.stringify(files.sort()))
