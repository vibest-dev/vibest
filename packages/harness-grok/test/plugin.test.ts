import childProcess from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"
import { afterAll, assert, beforeAll, describe, it } from "vitest"

import pkg from "../package.json" with { type: "json" }
import { files } from "../src/plugin.ts"

interface Recorded {
  readonly path: string
  readonly headers: http.IncomingHttpHeaders
  readonly body: string
}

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-grok-"))
  const tmp = path.join(dir, "tmp")
  fs.mkdirSync(tmp)

  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }

  const cli = path.join(dir, "vibest-cli")
  const main = path.join(import.meta.dirname, "../../cli/src/main.ts")
  fs.writeFileSync(cli, `#!/bin/sh\nexec "${process.execPath}" "${main}" "$@"\n`, { mode: 0o755 })
  const sockPath = path.join(dir, "vibest.sock")
  const recorded: Array<Recorded> = []
  let responder: () => { readonly status: number; readonly body?: string } = () => ({ status: 204 })

  const server = http.createServer((req, res) => {
    const chunks: Array<Buffer> = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      recorded.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") })
      const reply = responder()
      res.writeHead(reply.status, reply.body === undefined ? {} : { "content-type": "application/json" })
      res.end(reply.body ?? "")
    })
  })

  beforeAll(
    () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen(sockPath, () => resolve())
      }),
  )

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const run = (event: string, env: Record<string, string>, stdin = "{}") =>
    new Promise<{ readonly code: number; readonly stdout: string }>((resolve, reject) => {
      const hook = hooks[event]![0]!.hooks[0]!
      const args = hook.args.map((arg) => arg.replace("$" + "{GROK_PLUGIN_ROOT}", dir))

      const child = childProcess.spawn(hook.command, args, {
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", VIBEST_HOME: dir, VIBEST_CLI: cli, TMPDIR: tmp, ...env },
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
    VIBEST_PROJECT_ID: "11111111-1111-4111-8111-111111111111",
    VIBEST_PROCESS: "7",
  }

  const event = (name: string, sessionId: string, extra: Readonly<Record<string, string>> = {}) =>
    JSON.stringify({ hook_event_name: name, sessionId, ...extra })

  it("registers each hook as sh with the script under GROK_PLUGIN_ROOT, a 30 s timeout, and a fail-closed guard", () => {
    assert.deepStrictEqual(Object.keys(hooks), [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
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
      version: pkg.version,
      description: pkg.description,
    })
  })

  it("posts PreToolUse to /api/hook/grok/guard with full headers and prints vibestd's answer", async () => {
    recorded.length = 0
    responder = () => ({ status: 200, body: '{"decision":"deny","reason":"no"}' })
    const body = '{"hook_event_name":"PreToolUse","toolName":"run_terminal_command"}'
    assert.deepStrictEqual(await run("PreToolUse", agent, body), {
      code: 0,
      stdout: '{"decision":"deny","reason":"no"}',
    })
    assert.strictEqual(recorded.length, 1)
    assert.strictEqual(recorded[0]!.path, "/api/hook/grok/guard")
    assert.strictEqual(recorded[0]!.body, body)
    assert.strictEqual(recorded[0]!.headers["vibest-protocol"], String(PROTOCOL))
    assert.strictEqual(recorded[0]!.headers["vibest-plugin-version"], pkg.version)
    assert.strictEqual(recorded[0]!.headers["vibest-session-id"], agent.VIBEST_SESSION_ID)
    assert.strictEqual(recorded[0]!.headers["vibest-project-id"], agent.VIBEST_PROJECT_ID)
    assert.strictEqual(recorded[0]!.headers["vibest-harness"], "grok")
    assert.strictEqual(recorded[0]!.headers["vibest-process"], "7")
  })

  it("answers deny itself, naming why, when vibestd rejects, cannot be reached or vibest cannot run", async () => {
    responder = () => ({ status: 409, body: '{"error":"protocol mismatch"}' })
    const refused = await run("PreToolUse", agent, "{}")
    assert.strictEqual(refused.code, 0)
    assert.deepStrictEqual(JSON.parse(refused.stdout), {
      decision: "deny",
      reason: "vibest harness hook failed (HTTP 409); the tool call is refused.",
    })

    const missing = path.join(dir, "missing-vibest")
    const failed = JSON.parse((await run("PreToolUse", { ...agent, VIBEST_CLI: missing }, "{}")).stdout)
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
    responder = () => ({ status: 204 })
    const env = { ...agent, VIBEST_PROCESS: "8" }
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
        ["/api/hook/ready", "{}"],
        ["/api/hook/grok/prompt", prompt],
        ["/api/hook/grok/execution-end", stop],
        ["/api/hook/grok/execution-end", event("StopCancelled", "main", { cancelledBy: "user" })],
      ],
    )
  })

  it("is a no-op outside a vibest session", async () => {
    recorded.length = 0
    assert.deepStrictEqual(await run("PreToolUse", {}, "{}"), { code: 0, stdout: '{"decision":"allow"}' })
    assert.deepStrictEqual(await run("Stop", {}, event("Stop", "main")), { code: 0, stdout: "" })
    assert.strictEqual(recorded.length, 0)
  })
})
