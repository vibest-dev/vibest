import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import pkg from "../package.json" with { type: "json" }
import { files, PLUGIN } from "../src/plugin.ts"

describe("@vibest/harness-agy", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-agy-")
  const cli = path.join(import.meta.dirname, "../../cli/dist/vibest")
  const root = path.join(dir, PLUGIN)

  const agent = {
    VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
    VIBEST_PROJECT_ID: "11111111-1111-4111-8111-111111111111",
    VIBEST_PROCESS_ID: "3",
  }

  const run = (event: string, payload: { readonly conversationId?: string }, env: Record<string, string> = agent) =>
    new Promise<{ readonly code: number; readonly stdout: string }>((resolve, reject) => {
      const hooks = JSON.parse(files[`${PLUGIN}/hooks.json`]!).vibest as Record<
        string,
        Array<{ command?: string; hooks?: Array<{ command: string }> }>
      >

      const entry = hooks[event]![0]!

      const child = childProcess.spawn("sh", ["-c", entry.command ?? entry.hooks![0]!.command], {
        cwd: root,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", TMPDIR: dir, VIBEST_HOME: dir, VIBEST_CLI_PATH: cli, ...env },
        stdio: ["pipe", "pipe", "pipe"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (c: Buffer) => out.push(c))
      child.on("error", reject)
      child.on("close", (code) =>
        resolve({
          code: code ?? 1,
          stdout: Buffer.concat(out).toString("utf8").trim(),
        }),
      )
      child.stdin.end(JSON.stringify({ hookEventName: event, ...payload }, null, 2))
    })

  it("only the process's first conversation reports prompt and execution-end with full headers", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))

    assert.deepStrictEqual(await run("SessionStart", { conversationId: "root" }), { code: 0, stdout: "{}" })
    assert.strictEqual(recorded.length, 1)
    assert.strictEqual(recorded[0]!.method, "POST")
    assert.strictEqual(recorded[0]!.path, "/api/hook/agy/prompt")
    assert.strictEqual(recorded[0]!.headers["vibest-protocol"], String(PROTOCOL))
    assert.strictEqual(recorded[0]!.headers["user-agent"], `vibest-agy/${pkg.version}`)
    assert.strictEqual(recorded[0]!.headers["vibest-session-id"], `${agent.VIBEST_SESSION_ID};process=3`)
    assert.strictEqual(recorded[0]!.headers["vibest-project-id"], agent.VIBEST_PROJECT_ID)
    assert.strictEqual(recorded[0]!.headers["vibest-harness"], "agy")

    assert.deepStrictEqual(await run("SessionStart", { conversationId: "sub" }), { code: 0, stdout: "{}" })
    assert.deepStrictEqual(await run("Stop", { conversationId: "sub" }), { code: 0, stdout: '{"decision":"allow"}' })
    assert.strictEqual(recorded.length, 1)

    assert.deepStrictEqual(await run("PreInvocation", { conversationId: "root" }), { code: 0, stdout: "{}" })
    assert.deepStrictEqual(await run("Stop", { conversationId: "root" }), { code: 0, stdout: '{"decision":"allow"}' })
    assert.deepStrictEqual(
      recorded.map((r) => r.path),
      ["/api/hook/agy/prompt", "/api/hook/agy/prompt", "/api/hook/agy/execution-end"],
    )
  })

  it("in a pane started before VIBEST_PROCESS_ID, the process's first conversation is still the only one reported", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))
    const { VIBEST_PROCESS_ID: _, ...old } = agent
    const env = { ...old, VIBEST_PROCESS: "5" }

    assert.deepStrictEqual(await run("SessionStart", { conversationId: "old-root" }, env), { code: 0, stdout: "{}" })
    assert.deepStrictEqual(await run("SessionStart", { conversationId: "old-sub" }, env), { code: 0, stdout: "{}" })
    assert.strictEqual(recorded.length, 1)
    assert.isTrue(fs.existsSync(path.join(dir, `vibest-${process.getuid!()}`, `agy-${agent.VIBEST_SESSION_ID}-5`)))
  })

  it("posts PreToolUse to /api/hook/agy/guard, retries on 503, and fails closed when unreachable", async () => {
    recorded.length = 0
    const deny = '{"decision":"deny","reason":"no"}'
    respond(() => ({ status: 200, body: deny }))
    assert.deepStrictEqual(await run("PreToolUse", { conversationId: "sub" }), { code: 0, stdout: deny })
    assert.strictEqual(recorded.length, 1)
    assert.strictEqual(recorded[0]!.path, "/api/hook/agy/guard")

    recorded.length = 0
    let attempts = 0
    respond(() => {
      attempts++

      return attempts < 3
        ? { status: 503, body: '{"error":"stopping"}' }
        : { status: 200, body: '{"decision":"allow"}' }
    })

    assert.deepStrictEqual(await run("PreToolUse", { conversationId: "root" }), {
      code: 0,
      stdout: '{"decision":"allow"}',
    })
    assert.strictEqual(recorded.length, 3)

    const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-agy-missing-"))

    try {
      const failed = await run("PreToolUse", {}, { ...agent, VIBEST_HOME: missingHome })
      assert.strictEqual(failed.code, 0)
      assert.deepStrictEqual(JSON.parse(failed.stdout), {
        decision: "deny",
        reason: "vibestd unreachable; the tool call is refused.",
      })
      assert.include(fs.readFileSync(path.join(missingHome, "vibestd.log"), "utf8"), "did not reach vibestd")
    } finally {
      fs.rmSync(missingHome, { recursive: true, force: true })
    }
  })

  it("names why the guard failed when vibestd answers an error or vibest cannot run", async () => {
    respond(() => ({ status: 409, body: '{"error":"protocol mismatch"}' }))
    assert.deepStrictEqual(JSON.parse((await run("PreToolUse", {})).stdout), {
      decision: "deny",
      reason: "vibest harness hook failed (HTTP 409); the tool call is refused.",
    })

    const missing = path.join(dir, "missing-vibest")
    const failed = JSON.parse((await run("PreToolUse", {}, { ...agent, VIBEST_CLI_PATH: missing })).stdout)
    assert.strictEqual(failed.decision, "deny")
    assert.include(failed.reason, missing)
  })

  it("outside a vibest session nothing reaches vibest", async () => {
    recorded.length = 0
    assert.deepStrictEqual(await run("PreToolUse", {}, {}), { code: 0, stdout: '{"decision":"allow"}' })
    assert.deepStrictEqual(await run("Stop", { conversationId: "root" }, {}), {
      code: 0,
      stdout: '{"decision":"allow"}',
    })
    assert.strictEqual(recorded.length, 0)
  })
})
