import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

describe("@vibest/harness-codex", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-codex-")

  const run = (action: string, stdin: string, env: Readonly<Record<string, string>> = {}) =>
    new Promise<{ readonly stdout: string; readonly ms: number }>((resolve, reject) => {
      const started = Date.now()

      const child = childProcess.spawn("sh", [path.join(dir, "hooks/vibest.sh"), action], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          VIBEST_HOME: dir,
          VIBEST_CLI_PATH: binary,
          VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
          ...env,
        },
        stdio: ["pipe", "pipe", "pipe"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (c: Buffer) => out.push(c))
      child.stderr.resume()
      child.on("error", reject)
      child.on("close", () => resolve({ stdout: Buffer.concat(out).toString("utf8").trim(), ms: Date.now() - started }))
      child.stdin.end(stdin)
    })

  const posted = async (route: string) => {
    for (let i = 0; i < 200; i++) {
      const found = recorded.find((r) => r.path === route)

      if (found !== undefined) return found
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    return assert.fail(`nothing was posted to ${route}`)
  }

  it("posts the turn end without keeping Codex waiting for it", async () => {
    recorded.length = 0
    const body = '{"hook_event_name":"Stop"}'
    const slow = path.join(dir, "slow")
    fs.writeFileSync(slow, `#!/bin/sh\nsleep 3\nexec '${binary}' "$@"\n`, { mode: 0o755 })

    const { stdout, ms } = await run("end", body, { VIBEST_CLI_PATH: slow })

    assert.strictEqual(stdout, "")
    assert.isBelow(ms, 2000)
    assert.lengthOf(recorded, 0)
    assert.strictEqual((await posted("/api/hook/codex/execution-end")).body, body)
  }, 15_000)

  it("posts a failed model request as a turn end, and no other", async () => {
    recorded.length = 0
    await run("model", '{"hook_event_name":"PostModelRequest","status":"completed"}')
    await run("model", '{"hook_event_name":"PostModelRequest","status":"failed"}')

    await posted("/api/hook/codex/execution-end")
    assert.lengthOf(recorded, 1)
    assert.include(recorded[0]!.body, '"failed"')
  })

  it("hands Codex vibestd's refusal of a tool call, and refuses itself when vibestd cannot be asked", async () => {
    const deny = '{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"no"}}'
    respond(() => ({ status: 200, body: deny }))
    assert.strictEqual((await run("guard", "{}")).stdout, deny)

    const { stdout } = await run("guard", "{}", { VIBEST_CLI_PATH: path.join(dir, "missing") })
    assert.strictEqual(JSON.parse(stdout).hookSpecificOutput.permissionDecision, "deny")
  })
})
