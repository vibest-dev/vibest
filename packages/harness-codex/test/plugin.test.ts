import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import pkg from "../package.json" with { type: "json" }
import { files } from "../src/plugin.ts"

describe("@vibest/harness-codex", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-codex-")
  const cli = path.join(import.meta.dirname, "../../cli/dist/vibest")

  const run = (action: string, env: Record<string, string>, stdin = "{}") =>
    new Promise<{ readonly code: number; readonly stdout: string }>((resolve, reject) => {
      const child = childProcess.spawn("sh", [path.join(dir, "hooks/vibest.sh"), action], {
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", VIBEST_HOME: dir, VIBEST_CLI_PATH: cli, ...env },
        stdio: ["pipe", "pipe", "inherit"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (c: Buffer) => out.push(c))
      child.on("error", reject)
      child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(out).toString("utf8").trim() }))
      child.stdin.end(stdin)
    })

  const agent = { VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd", VIBEST_PROCESS_ID: "7" }

  it("posts PreToolUse to /api/hook/codex/guard with full headers and prints vibestd's answer", async () => {
    recorded.length = 0
    const deny = '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny"}}'
    respond(() => ({ status: 200, body: deny }))
    const body = '{"hook_event_name":"PreToolUse","tool_name":"Bash"}'
    assert.deepStrictEqual(await run("guard", agent, body), { code: 0, stdout: deny })
    assert.strictEqual(recorded.length, 1)
    assert.strictEqual(recorded[0]!.path, "/api/hook/codex/guard")
    assert.strictEqual(recorded[0]!.body, body)
    assert.strictEqual(recorded[0]!.headers["vibest-protocol"], String(PROTOCOL))
    assert.strictEqual(recorded[0]!.headers["user-agent"], `vibest-codex/${pkg.version}`)
    assert.strictEqual(recorded[0]!.headers["vibest-session-id"], `${agent.VIBEST_SESSION_ID};process=7`)
    assert.strictEqual(recorded[0]!.headers["vibest-harness"], "codex")
  })

  it("answers deny itself, naming why, when vibestd rejects or cannot be reached", async () => {
    const reason = (stdout: string) => JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason as string

    respond(() => ({ status: 409, body: '{"error":"protocol mismatch"}' }))
    const refused = await run("guard", agent)
    assert.strictEqual(refused.code, 0)
    assert.strictEqual(reason(refused.stdout), "vibest harness hook failed (HTTP 409); the tool call is refused.")

    const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-codex-missing-"))

    try {
      const unreachable = await run("guard", { ...agent, VIBEST_HOME: missingHome })
      assert.strictEqual(reason(unreachable.stdout), "vibestd unreachable; the tool call is refused.")
    } finally {
      fs.rmSync(missingHome, { recursive: true, force: true })
    }
  })

  it("posts SessionStart's session id and ready, each prompt and each turn end, printing nothing", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))
    const start = '{"hook_event_name":"SessionStart","session_id":"s1","source":"startup"}'
    const prompt = '{"hook_event_name":"UserPromptSubmit","session_id":"s1","prompt":"hi"}'
    const stop = '{"hook_event_name":"Stop","session_id":"s1","last_assistant_message":"ok"}'

    for (const [action, body] of [
      ["start", start],
      ["prompt", prompt],
      ["stop", stop],
    ] as const)
      assert.deepStrictEqual(await run(action, agent, body), { code: 0, stdout: "" }, action)

    assert.deepStrictEqual(
      recorded.map((r) => [r.path, r.body]),
      [
        ["/api/hook/codex/prompt", start],
        ["/api/hook/codex/ready", "{}"],
        ["/api/hook/codex/prompt", prompt],
        ["/api/hook/codex/execution-end", stop],
      ],
    )
  })

  it("binds a turn to the execution vibestd answered for its prompt and names it at that turn's end", async () => {
    recorded.length = 0
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-codex-turns-"))
    const env = { ...agent, TMPDIR: tmp }
    const turn = (id: string, rest: string) => `{"hook_event_name":"${rest}","session_id":"s1","turn_id":"${id}"}`

    try {
      respond(() => ({ status: 200, body: '{"executionId":6}' }))
      await run("prompt", env, turn("t1", "UserPromptSubmit"))
      respond(() => ({ status: 204 }))
      await run("stop", env, turn("t2", "Stop"))
      await run("stop", env, turn("t1", "Stop"))
      await run("stop", env, turn("t1", "Stop"))
      assert.deepStrictEqual(
        recorded.slice(1).map((r) => r.body),
        [turn("t2", "Stop"), `{"executionId":6,${turn("t1", "Stop").slice(1)}`, turn("t1", "Stop")],
      )
      const [own] = fs.readdirSync(tmp)
      assert.strictEqual(own, `vibest-${process.getuid!()}`)
      assert.strictEqual(fs.statSync(path.join(tmp, own!)).mode & 0o777, 0o700)
      assert.deepStrictEqual(fs.readdirSync(path.join(tmp, own!)), [])
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it("is a no-op outside a vibest session", async () => {
    recorded.length = 0
    assert.deepStrictEqual(await run("guard", {}), { code: 0, stdout: "" })
    assert.deepStrictEqual(await run("stop", {}), { code: 0, stdout: "" })
    assert.strictEqual(recorded.length, 0)
  })
})
