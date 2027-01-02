import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

describe("@vibest/harness-qwen", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-qwen-")
  const tmp = path.join(dir, "tmp")
  fs.mkdirSync(tmp)

  const run = (action: string, stdin: string) =>
    new Promise<string>((resolve, reject) => {
      const child = childProcess.spawn("sh", [path.join(dir, "vibest.sh"), action], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          VIBEST_HOME: dir,
          VIBEST_CLI_PATH: binary,
          VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
          VIBEST_PROCESS_ID: "7",
          TMPDIR: tmp,
        },
        stdio: ["pipe", "pipe", "inherit"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (chunk: Buffer) => out.push(chunk))
      child.on("error", reject)
      child.on("close", () => resolve(Buffer.concat(out).toString("utf8").trim()))
      child.stdin.end(stdin)
    })

  it("refuses a tool call, naming why, when vibestd rejects it", async () => {
    respond(() => ({ status: 409, body: '{"error":"protocol mismatch"}' }))
    assert.deepStrictEqual(JSON.parse(await run("guard", "{}")), {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "vibest harness hook failed (HTTP 409); the tool call is refused.",
      },
    })
  })

  it("reports the idle notification as a turn end only for a turn that nothing else ended", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))

    for (const action of ["idle", "prompt", "stop", "idle", "prompt", "idle"]) await run(action, action)

    assert.deepStrictEqual(
      recorded.map((request) => request.body),
      ["prompt", "stop", "prompt", "idle"],
    )
  })

  it("ends no turn for an idle notification that a later prompt overtook", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))

    await run("prompt", "first")
    const idle = run("idle", "late")
    await new Promise((resolve) => setTimeout(resolve, 300))
    await run("prompt", "second")
    await idle

    assert.deepStrictEqual(
      recorded.map((request) => request.body),
      ["first", "second"],
    )
  })
})
