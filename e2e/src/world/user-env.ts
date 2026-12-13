import childProcess from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { World } from "../world.ts"

const shellSessionState = /^(_|PWD|OLDPWD|SHLVL|HISTFILE|FNM_MULTISHELL_PATH|__MISE_.*|_P9K_.*|P9K_.*)$/
const runnerOnly = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_.*|VIBEST_.*|HERDR_.*|HC_.*|PI_PACKAGE_DIR)$/

export const realModelAccess =
  /^(ANTHROPIC_.*|OPENAI_.*|GEMINI_.*|GOOGLE_.*|XAI_.*|OPENROUTER_.*|.*_API_KEY|CLAUDE_CODE_.*|AWS_.*|VERTEX_.*|CLOUD_ML_.*|.*_MODEL|.*_BASE_URL)$/

export const secretName = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|PROXY/i

export const keptForAModel = (name: string) =>
  !realModelAccess.test(name) && !(secretName.test(name) && !/PROXY/i.test(name))

export const worldEnv = (
  world: Pick<World, "login" | "root" | "vibestHome" | "config" | "shellDir" | "configHome" | "hcSocket">,
  binary: string,
  registryPort: number | undefined,
  agyxProfile: string | undefined,
  extra: Record<string, string | undefined> = {},
): Record<string, string> => {
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(world.login).filter(([name]) => keptForAModel(name)))

  Object.assign(
    env,
    {
      VIBEST_HOME: world.vibestHome,
      VIBEST_TEST_BUILTINS: world.root,
      PI_CODING_AGENT_DIR: world.config.pi,
      CLAUDE_CONFIG_DIR: world.config.claude,
      AGYX_PROFILE: agyxProfile,
      GROK_DISABLE_AUTOUPDATER: "1",
      PATH: [path.dirname(binary), world.login.PATH].join(":"),
      TMPDIR: path.join(world.root, "tmp"),
      HISTFILE: path.join(world.shellDir, ".bash_history"),
      ZDOTDIR: world.shellDir,
      BASH_ENV: path.join(world.shellDir, ".bash_env"),
      XDG_CONFIG_HOME: world.configHome,
      HC_SOCKET: world.hcSocket,
      GIT_AUTHOR_NAME: "vibest e2e",
      GIT_AUTHOR_EMAIL: "e2e@vibest.invalid",
      GIT_COMMITTER_NAME: "vibest e2e",
      GIT_COMMITTER_EMAIL: "e2e@vibest.invalid",
      npm_config_registry: `http://127.0.0.1:${registryPort}`,
    },
    extra,
  )

  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined))
}

export const capture = (home = os.homedir(), shell = process.env.SHELL || "/bin/zsh") => {
  const base = {
    HOME: home,
    USER: os.userInfo().username,
    LOGNAME: os.userInfo().username,
    SHELL: shell,
    TERM: "xterm-256color",
    LANG: process.env.LANG || "en_US.UTF-8",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    HISTFILE: "/dev/null",
  }

  const r = childProcess.spawnSync(shell, ["-l", "-i", "-c", "unset HISTFILE; env -0"], {
    env: base,
    cwd: home,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  })

  if (r.status !== 0 || r.stdout.length === 0)
    throw new Error(`could not read the login environment of ${shell} (exit ${r.status ?? r.signal})`)
  const env: Record<string, string> = {}

  for (const pair of r.stdout.toString("utf8").split("\0")) {
    const at = pair.indexOf("=")

    if (at <= 0) continue
    const name = pair.slice(0, at)

    if (shellSessionState.test(name) || runnerOnly.test(name) || realModelAccess.test(name)) continue
    env[name] = pair.slice(at + 1)
  }

  for (const name of ["NO_PROXY", "no_proxy"])
    env[name] = [...new Set([...(env[name] ?? "").split(","), "127.0.0.1", "localhost"].filter(Boolean))].join(",")

  return env
}

export const historyFiles = (home = os.homedir()) => [
  path.join(home, ".zsh_history"),
  path.join(home, ".bash_history"),
  path.join(home, ".local", "share", "fish", "fish_history"),
]

export const configWithoutHc = async (dir: string, user: string) => {
  await fs.mkdir(dir, { mode: 0o700 })
  const names = await fs.readdir(user).catch((): Array<string> => [])

  for (const name of names) if (name !== "herdr-core") await fs.symlink(path.join(user, name), path.join(dir, name))

  if (!names.includes("herdr")) await fs.mkdir(path.join(dir, "herdr"))
}
