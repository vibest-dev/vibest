import { afterEach, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { historyNaming } from "../src/runner/invariants.ts"
import { shellsKeepingTheWorld } from "../src/world.ts"
import { redactor } from "../src/world/redact.ts"
import { capture, worldEnv } from "../src/world/user-env.ts"

const zsh = Bun.which("zsh")

const dirs: Array<string> = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

const temp = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-env-test-"))
  dirs.push(dir)

  return dir
}

const fakeHome = async () => {
  const home = await temp()
  const history = path.join(home, ".zsh_history")
  await fs.writeFile(history, ": 1700000000:0;echo earlier\n")
  await fs.writeFile(
    path.join(home, ".zshrc"),
    [
      '[ -z "$HISTFILE" ] && HISTFILE=$HOME/.zsh_history',
      "HISTSIZE=1000",
      "SAVEHIST=1000",
      "setopt INC_APPEND_HISTORY SHARE_HISTORY EXTENDED_HISTORY",
      "export FROM_RC=yes",
      "export ANTHROPIC_BASE_URL=https://real.example",
      "export SOME_SERVICE_KEY=secret-from-rc",
      "export HTTPS_PROXY=http://proxy.example",
      "",
    ].join("\n"),
  )

  return { home, history, before: await fs.readFile(history, "utf8") }
}

const typeIntoShell = async (home: string) => {
  const p = Bun.spawn([zsh!, "-i"], {
    cwd: home,
    env: { HOME: home, PATH: "/usr/bin:/bin" },
    stdin: new TextEncoder().encode("echo typed-into-pane\n"),
    stdout: "ignore",
    stderr: "ignore",
  })

  await p.exited
}

test.if(zsh !== null)("reading the login environment writes nothing to the shell history", async () => {
  const { home, history, before } = await fakeHome()
  const env = capture(home, zsh!)
  expect(env.FROM_RC).toBe("yes")
  expect(env.ANTHROPIC_BASE_URL).toBeUndefined()
  expect(env.HISTFILE).toBeUndefined()
  expect(await fs.readFile(history, "utf8")).toBe(before)
})

test.if(zsh !== null)("commands typed into a world's pane shells stay out of the user's history", async () => {
  const { home, history, before } = await fakeHome()
  await typeIntoShell(home)
  expect(await fs.readFile(history, "utf8")).toContain("typed-into-pane")
  await fs.writeFile(history, before)
  const shellDir = path.join(home, "shell")
  const configHome = path.join(home, "config")
  const login = capture(home, zsh!)
  await fs.mkdir(path.join(home, "tmp"))
  await shellsKeepingTheWorld(shellDir, configHome, login.BASH_ENV)

  const world = {
    login,
    root: home,
    vibestHome: path.join(home, "vibest"),
    config: { pi: path.join(home, "pi-agent"), claude: path.join(home, "claude") },
    shellDir,
    configHome,
    hcSocket: path.join(home, "hc.sock"),
  }

  const env = worldEnv(world, "/usr/bin/vibest", 1234, undefined)

  expect(login.SOME_SERVICE_KEY).toBe("secret-from-rc")
  expect(env.SOME_SERVICE_KEY).toBeUndefined()
  expect(env.HTTPS_PROXY).toBe("http://proxy.example")
  expect(env.HOME).toBe(home)
  expect(env.ZDOTDIR).toBe(shellDir)
  expect(env.HISTFILE).toBe(path.join(shellDir, ".bash_history"))
  expect(env.BASH_ENV).toBe(path.join(shellDir, ".bash_env"))
  expect(env.XDG_CONFIG_HOME).toBe(configHome)
  expect(redactor(login, [])("SOME_SERVICE_KEY=secret-from-rc")).toBe("SOME_SERVICE_KEY=<redacted>")

  const out = Bun.spawn([zsh!, "-i"], {
    cwd: home,
    env,
    stdin: new TextEncoder().encode('echo "rc:$FROM_RC"\n'),
    stdout: "pipe",
    stderr: "ignore",
  })

  expect(await new Response(out.stdout).text()).toContain("rc:yes")
  expect(await out.exited).toBe(0)
  expect(await fs.readFile(history, "utf8")).toBe(before)
  expect(await fs.readFile(path.join(shellDir, ".zsh_history"), "utf8")).toContain('echo "rc:$FROM_RC"')
})

test("the history invariant names a history file that holds a command from this run's worlds", async () => {
  const dir = await temp()
  const mine = path.join(dir, ".zsh_history")
  const other = path.join(dir, ".bash_history")
  await fs.writeFile(mine, ": 1:0;pi --append-system-prompt /tmp/vbe-AbC123/tmp/x\n")
  await fs.writeFile(other, "ls /tmp/vbe-Other1\n")
  expect(await historyNaming(["/tmp/vbe-AbC123", "/private/tmp/vbe-Zz9"], [mine, other])).toEqual([mine])
})
