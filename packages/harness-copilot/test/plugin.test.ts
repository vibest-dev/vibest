import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

const recording = (name: string) =>
  fs
    .readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
    .trim()
    .split("\n")

const SESSION = "44444444-4444-4444-8444-444444444444"

const GUARD =
  '{"sessionId":"33333333-3333-4333-8333-333333333333","timestamp":1798875877655,"cwd":"/w/tools","toolCallId":"call_1","toolName":"bash","toolArgs":{"command":"echo SHELL-OK"}}'

describe("@vibest/harness-copilot, over what Copilot CLI 1.0.129 gave its hooks", () => {
  const { dir, recorded, respond } = hookServer(files, "vibest-copilot-")

  const run = (action: string, stdin: string, env: Readonly<Record<string, string>> = {}) =>
    new Promise<string>((resolve, reject) => {
      const child = childProcess.spawn("sh", [path.join(dir, "vibest.sh"), action], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: dir,
          TMPDIR: dir,
          COPILOT_HOME: dir,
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
      child.on("close", () => resolve(Buffer.concat(out).toString("utf8").trim()))
      child.stdin.end(stdin)
    })

  const postedTimes = async (route: string, times: number) => {
    for (let i = 0; i < 300; i++) {
      if (recorded.filter((r) => r.path === route).length >= times) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    assert.fail(`${route} was not posted ${times} times`)
  }

  it("runs the guard for every tool, and the question hook beside it for ask_user", () => {
    const { hooks } = JSON.parse(files["hooks.json"])

    assert.deepStrictEqual(
      hooks.preToolUse.map((hook: { bash: string; matcher?: string }) => [hook.matcher, hook.bash.split(" ").at(-1)]),
      [
        [undefined, "guard"],
        ["ask_user", "request"],
      ],
    )
  })

  it("reports each turn's end before the next prompt, the second queued with Ctrl+Q", async () => {
    recorded.length = 0
    const events = path.join(dir, "session-state", SESSION, "events.jsonl")
    fs.mkdirSync(path.dirname(events), { recursive: true })
    fs.writeFileSync(events, "")
    const lines = recording("queued.jsonl")
    let written = 0

    for (const hook of recording("queued-hooks.jsonl").map((line) => JSON.parse(line))) {
      const { timestamp } = JSON.parse(hook.raw)
      const own = lines.findIndex((line) => line.includes(`"timestamp":${timestamp}`))
      fs.appendFileSync(events, lines.slice(written, own + 1).join("\n") + "\n")
      written = own + 1
      assert.isAbove(written, 0)
      await run(hook.event === "agentStop" ? "stop" : "prompt", hook.raw)
    }

    await postedTimes("/api/hook/copilot/execution-end", 2)

    assert.deepStrictEqual(
      recorded.map((r) => [r.path.split("/").at(-1), JSON.parse(r.body).timestamp]),
      [
        ["prompt", 1798875881469],
        ["prompt", 1798875889802],
        ["execution-end", 1798875889870],
        ["prompt", 1798875889913],
        ["execution-end", 1798875889977],
      ],
    )
  }, 30_000)

  it("reports a turn's end once, and before the next prompt, while the watcher is still posting it", async () => {
    recorded.length = 0
    const events = path.join(dir, "session-state", "slow", "events.jsonl")
    const posting = path.join(dir, "posting")
    const slow = path.join(dir, "slow-vibest")
    fs.mkdirSync(path.dirname(events), { recursive: true })
    fs.writeFileSync(events, "")
    fs.writeFileSync(
      slow,
      `#!/bin/sh\ncase "$3" in */execution-end) : >"${posting}"; sleep 2 ;; esac\nexec "${binary}" "$@"\n`,
      { mode: 0o755 },
    )

    const env = { VIBEST_CLI_PATH: slow, VIBEST_PROCESS_ID: "slow" }

    await run("prompt", '{"sessionId":"slow","timestamp":1}', env)
    await run("stop", '{"sessionId":"slow","timestamp":2}', env)
    fs.appendFileSync(events, '{"data":{"hookType":"agentStop","input":{"timestamp":2}}}\n')

    for (let i = 0; i < 300 && !fs.existsSync(posting); i++) await new Promise((resolve) => setTimeout(resolve, 20))
    await run("prompt", '{"sessionId":"slow","timestamp":3}', env)

    assert.deepStrictEqual(
      recorded.map((r) => [r.path.split("/").at(-1), JSON.parse(r.body).timestamp]),
      [
        ["prompt", 1],
        ["execution-end", 2],
        ["prompt", 3],
      ],
    )
  }, 30_000)

  it("posts a question as Copilot asks it", async () => {
    recorded.length = 0
    const body = '{"toolName":"ask_user","toolCallId":"call_1","toolArgs":{"message":"Which color?"}}'
    await run("request", body)

    assert.deepStrictEqual(
      recorded.map((r) => [r.path, r.body]),
      [["/api/hook/copilot/request", body]],
    )
  })

  it("hands Copilot vibestd's refusal of a tool call, and refuses itself when vibestd cannot be asked", async () => {
    const deny = '{"permissionDecision":"deny","permissionDecisionReason":"no"}'
    respond(() => ({ status: 200, body: deny }))
    assert.strictEqual(await run("guard", GUARD), deny)

    const offline = await run("guard", GUARD, { VIBEST_CLI_PATH: path.join(dir, "missing") })
    assert.strictEqual(JSON.parse(offline).permissionDecision, "deny")
  })
})
