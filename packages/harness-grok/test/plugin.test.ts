import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { PROTOCOL } from "@vibest/schema/version"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import pkg from "../package.json" with { type: "json" }
import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

interface Command {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly timeout: number
  readonly failClosed?: boolean
}

const hooks = JSON.parse(files["hooks/hooks.json"]).hooks as Record<
  string,
  ReadonlyArray<{ readonly matcher?: string; readonly hooks: ReadonlyArray<Command> }>
>

describe("@vibest/harness-grok", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-grok-")
  const tmp = path.join(dir, "tmp")
  fs.mkdirSync(tmp)

  const run = (event: string, env: Record<string, string>, stdin = "{}", matcher?: string) =>
    new Promise<{ readonly code: number; readonly stdout: string }>((resolve, reject) => {
      const hook = hooks[event]!.find((entry) => matcher === undefined || entry.matcher === matcher)!.hooks[0]!
      const args = hook.args.map((arg) => arg.replace("$" + "{GROK_PLUGIN_ROOT}", dir))

      const child = childProcess.spawn(hook.command, args, {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          VIBEST_HOME: dir,
          VIBEST_CLI_PATH: binary,
          TMPDIR: tmp,
          ...env,
        },
        stdio: ["pipe", "pipe", "inherit"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (c: Buffer) => out.push(c))
      child.on("error", reject)
      child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(out).toString("utf8").trim() }))
      child.stdin.end(stdin)
    })

  const agent = {
    VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
    VIBEST_PROCESS_ID: "7",
  }

  const event = (name: string, sessionId: string, extra: Readonly<Record<string, string>> = {}) =>
    JSON.stringify({ hook_event_name: name, sessionId, ...extra })

  it("registers each hook as sh with the script under GROK_PLUGIN_ROOT, a 30 s timeout, and a fail-closed guard", () => {
    assert.deepStrictEqual(Object.keys(hooks), [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "PostToolUseFailure",
      "Stop",
      "StopFailure",
      "StopCancelled",
    ])

    for (const [name, entries] of Object.entries(hooks))
      for (const hook of entries[0]!.hooks) {
        assert.strictEqual(hook.command, "sh", name)
        assert.strictEqual(hook.args[0], "$" + "{GROK_PLUGIN_ROOT}/hooks/vibest.sh", name)
        assert.strictEqual(hook.timeout, 30, name)
      }

    assert.strictEqual(hooks.PreToolUse![0]!.matcher, "")
    assert.isTrue(hooks.PreToolUse![0]!.hooks[0]!.failClosed)
    assert.deepStrictEqual(JSON.parse(files["plugin.json"]), {
      name: "vibest",
      version,
      description: pkg.description,
    })
  })

  it("posts PreToolUse to /api/hook/grok/guard with full headers and prints vibestd's answer", async () => {
    recorded.length = 0
    respond(() => ({ status: 200, body: '{"decision":"deny","reason":"no"}' }))
    const body = '{"hook_event_name":"PreToolUse","toolName":"run_terminal_command"}'
    assert.deepStrictEqual(await run("PreToolUse", agent, body), {
      code: 0,
      stdout: '{"decision":"deny","reason":"no"}',
    })
    assert.strictEqual(recorded.length, 1)
    assert.strictEqual(recorded[0]!.path, "/api/hook/grok/guard")
    assert.strictEqual(recorded[0]!.body, body)
    assert.strictEqual(recorded[0]!.headers["vibest-protocol"], String(PROTOCOL))
    assert.strictEqual(recorded[0]!.headers["user-agent"], `vibest-grok/${version}`)
    assert.strictEqual(recorded[0]!.headers["vibest-session-id"], `${agent.VIBEST_SESSION_ID};process=7`)
    assert.isUndefined(recorded[0]!.headers["vibest-project-id"])
    assert.strictEqual(recorded[0]!.headers["vibest-harness"], "grok")
  })

  it("reports its own questions before the dialog and on submission or failure without answering Grok", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))
    const env = { ...agent, VIBEST_PROCESS_ID: "10" }
    const toolName = "ask_user_question"

    for (const name of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) {
      const input = event(name, "main", { toolName, toolUseId: "call" })
      assert.deepStrictEqual(await run(name, env, input, toolName), { code: 0, stdout: "" })
      assert.strictEqual(recorded.at(-1)?.body, input)
      assert.strictEqual(recorded.at(-1)?.path, "/api/hook/grok/request")
      await run(name, env, event(name, "sub", { toolName }), toolName)
    }

    assert.lengthOf(recorded, 3)
  })

  it("answers deny itself, naming why, when vibestd rejects, cannot be reached or vibest cannot run", async () => {
    respond(() => ({ status: 409, body: '{"error":"protocol mismatch"}' }))
    const refused = await run("PreToolUse", agent, "{}")
    assert.strictEqual(refused.code, 0)
    assert.deepStrictEqual(JSON.parse(refused.stdout), {
      decision: "deny",
      reason: "vibest harness hook failed (HTTP 409); the tool call is refused.",
    })

    const missing = path.join(dir, "missing-vibest")
    const failed = JSON.parse((await run("PreToolUse", { ...agent, VIBEST_CLI_PATH: missing }, "{}")).stdout)
    assert.strictEqual(failed.decision, "deny")
    assert.include(failed.reason, missing)

    const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-grok-missing-"))

    try {
      const unreachable = await run("PreToolUse", { ...agent, VIBEST_HOME: missingHome }, "{}")
      assert.deepStrictEqual(JSON.parse(unreachable.stdout), {
        decision: "deny",
        reason: "vibestd unreachable; the tool call is refused.",
      })
      assert.include(fs.readFileSync(path.join(missingHome, "vibestd.log"), "utf8"), "did not reach vibestd")
    } finally {
      fs.rmSync(missingHome, { recursive: true, force: true })
    }
  })

  it("reports ready at SessionStart, then posts only its own session's prompts and turn ends, printing nothing", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))
    const env = { ...agent, VIBEST_PROCESS_ID: "8" }
    const prompt = event("UserPromptSubmit", "main", { prompt: "hi" })
    const stop = event("Stop", "main", { reason: "end_turn", lastAssistantMessage: "ok" })

    for (const [name, body] of [
      ["SessionStart", event("SessionStart", "main", { source: "new" })],
      ["UserPromptSubmit", prompt],
      ["UserPromptSubmit", event("UserPromptSubmit", "sub", { prompt: "sub task" })],
      ["Stop", event("Stop", "sub", { reason: "end_turn" })],
      ["Stop", stop],
      ["StopCancelled", event("StopCancelled", "main", { cancelledBy: "user" })],
    ] as const)
      assert.deepStrictEqual(await run(name, env, body), { code: 0, stdout: "" }, name)

    assert.deepStrictEqual(
      recorded.map((r) => [r.path, r.body]),
      [
        ["/api/hook/grok/ready", "{}"],
        ["/api/hook/grok/prompt", prompt],
        ["/api/hook/grok/execution-end", stop],
        ["/api/hook/grok/execution-end", event("StopCancelled", "main", { cancelledBy: "user" })],
      ],
    )
  })

  it("drops a cancelled turn's StopCancelled that arrives after the next turn's UserPromptSubmit", async () => {
    recorded.length = 0
    respond(() => ({ status: 204 }))
    const env = { ...agent, VIBEST_PROCESS_ID: "9" }
    const next = event("UserPromptSubmit", "main", { prompt: "next", promptId: "p2" })
    const done = event("Stop", "main", { reason: "end_turn", lastAssistantMessage: "ok", promptId: "p2" })

    for (const [name, body] of [
      ["UserPromptSubmit", event("UserPromptSubmit", "main", { prompt: "first", promptId: "p1" })],
      ["UserPromptSubmit", next],
      ["StopCancelled", event("StopCancelled", "main", { cancelledBy: "user", promptId: "p1" })],
      ["Stop", done],
    ] as const)
      assert.deepStrictEqual(await run(name, env, body), { code: 0, stdout: "" }, name)

    assert.deepStrictEqual(recorded.map((r) => [r.path, r.body]).slice(1), [
      ["/api/hook/grok/prompt", next],
      ["/api/hook/grok/execution-end", done],
    ])
  })

  it("is a no-op outside a vibest session", async () => {
    recorded.length = 0
    assert.deepStrictEqual(await run("PreToolUse", {}, "{}"), { code: 0, stdout: '{"decision":"allow"}' })
    assert.deepStrictEqual(await run("Stop", {}, event("Stop", "main")), { code: 0, stdout: "" })
    assert.strictEqual(recorded.length, 0)
  })
})
