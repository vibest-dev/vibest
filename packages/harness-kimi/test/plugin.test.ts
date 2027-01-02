import childProcess from "node:child_process"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

describe("@vibest/harness-kimi", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-kimi-")

  const run = (action: string, stdin: string, env: Readonly<Record<string, string>> = {}) =>
    new Promise<{ readonly stdout: string; readonly code: number | null }>((resolve, reject) => {
      const child = childProcess.spawn("sh", [path.join(dir, "hook.sh"), action], {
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
      child.on("close", (code) => resolve({ stdout: Buffer.concat(out).toString("utf8").trim(), code }))
      child.stdin.end(stdin)
    })

  it("asks Kimi Code for the events vibest follows", () => {
    const manifest: { hooks: Array<{ event: string; command: string }> } = JSON.parse(files["kimi.plugin.json"])

    assert.deepStrictEqual(
      manifest.hooks.map(({ event, command }) => [event, command]),
      [
        ["SessionStart", "sh ./hook.sh start"],
        ["TurnStarted", "sh ./hook.sh prompt"],
        ["PreToolUse", "sh ./hook.sh guard"],
        ["Stop", "sh ./hook.sh end"],
        ["StopFailure", "sh ./hook.sh end"],
        ["Interrupt", "sh ./hook.sh end"],
      ],
    )
  })

  it("does nothing outside a vibest session", async () => {
    recorded.length = 0

    assert.deepStrictEqual(await run("guard", "{}", { VIBEST_SESSION_ID: "" }), { stdout: "", code: 0 })
    assert.lengthOf(recorded, 0)
  })

  it("hands Kimi Code vibestd's answer to a tool call, and exits 2 when vibestd cannot be asked", async () => {
    const deny =
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"no"}}'

    respond(() => ({ status: 200, body: deny }))
    assert.deepStrictEqual(await run("guard", "{}"), { stdout: deny, code: 0 })

    assert.strictEqual((await run("guard", "{}", { VIBEST_CLI_PATH: path.join(dir, "missing") })).code, 2)
  })
})
