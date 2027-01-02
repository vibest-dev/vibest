import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const files = writeFiles("0.0.0")

describe("@vibest/harness-codex", () => {
  const { dir } = hookServer(files, "vibest-codex-")

  const cli = (name: string, body: string) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })

    return file
  }

  const run = (action: string, VIBEST_CLI_PATH: string) => {
    const started = Date.now()

    const { stdout } = childProcess.spawnSync("sh", [path.join(dir, "hooks/vibest.sh"), action], {
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", VIBEST_SESSION_ID: "s", VIBEST_CLI_PATH },
      input: "{}",
      encoding: "utf8",
    })

    return { stdout, ms: Date.now() - started }
  }

  it("lets Codex go on while the turn end is still being posted", () => {
    const { stdout, ms } = run("end", cli("slow", "sleep 3"))

    assert.strictEqual(stdout, "")
    assert.isBelow(ms, 2000)
  })

  it("refuses the tool call when vibestd cannot be asked", () => {
    const { stdout } = run("guard", cli("down", "exit 1"))

    assert.strictEqual(JSON.parse(stdout).hookSpecificOutput.permissionDecision, "deny")
  })
})
