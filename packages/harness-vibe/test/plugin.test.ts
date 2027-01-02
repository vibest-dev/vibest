import childProcess from "node:child_process"
import path from "node:path"

import { workspaceCli } from "@vibest/harness-build/cli"
import { hookServer } from "@vibest/util/fakes/hook-server"
import { assert, describe, it } from "vitest"

import { files as writeFiles } from "../src/plugin.ts"

const { version, binary } = workspaceCli()
const files = writeFiles(version)

describe("@vibest/harness-vibe", () => {
  const { dir, respond } = hookServer(files, "vibest-vibe-")

  const guard = (env: Readonly<Record<string, string>> = {}) =>
    new Promise<string>((resolve, reject) => {
      const child = childProcess.spawn("sh", [path.join(dir, "hooks/vibest.sh"), "guard"], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          VIBEST_HOME: dir,
          VIBEST_CLI_PATH: binary,
          VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
          ...env,
        },
        stdio: ["pipe", "pipe", "ignore"],
      })

      const out: Array<Buffer> = []
      child.stdout.on("data", (c: Buffer) => out.push(c))
      child.on("error", reject)
      child.on("close", () => resolve(Buffer.concat(out).toString("utf8").trim()))
      child.stdin.end("{}")
    })

  it("hands Mistral Vibe vibestd's refusal of a tool call, and refuses itself when vibestd cannot be asked", async () => {
    const deny = '{"decision":"deny","reason":"no"}'
    respond(() => ({ status: 200, body: deny }))
    assert.strictEqual(await guard(), deny)
    assert.strictEqual(JSON.parse(await guard({ VIBEST_CLI_PATH: path.join(dir, "missing") })).decision, "deny")
  })
})
