import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"

import { materializeAssets, packDirectoryArchive } from "../src/assets-archive.ts"

describe("assets archive", () => {
  it("packs and materializes harnesses/ and skills/ with executable mode preserved", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-assets-"))
    const execSrc = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-exec-"))

    try {
      fs.writeFileSync(path.join(execSrc, "hook.sh"), "#!/bin/sh\necho ok\n", { mode: 0o755 })

      const archive = packDirectoryArchive([
        { prefix: "harnesses", dir: execSrc },
        { prefix: "skills", dir: path.join(import.meta.dirname, "../../../skills") },
      ])

      const materialized = materializeAssets(home, "1.2.3", archive)
      assert.strictEqual(fs.statSync(path.join(materialized.harnesses, "hook.sh")).mode & 0o111, 0o111)
      assert.isTrue(fs.existsSync(path.join(materialized.skills, "core/SKILL.md")))
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
      fs.rmSync(execSrc, { recursive: true, force: true })
    }
  })
})
