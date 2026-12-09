import childProcess from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..")

const quoted = (value: string): string => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`

export const seatbeltProfile = (deny: ReadonlyArray<string>, allow: ReadonlyArray<string>): string => {
  const lines = ["(version 1)", "(allow default)"]

  for (const dir of deny) lines.push(`(deny file-read* (subpath ${quoted(dir)}))`)

  for (const dir of allow) lines.push(`(allow file-read* (subpath ${quoted(dir)}))`)

  return `${lines.join("\n")}\n`
}

export const seatbeltCommand = (profile: string | undefined, argv: ReadonlyArray<string>): ReadonlyArray<string> =>
  profile === undefined ? argv : ["sandbox-exec", "-f", profile, ...argv]

export const GITHUB_GIT_CONFIG = {
  GIT_CONFIG_COUNT: "4",
  GIT_CONFIG_KEY_0: "url.https://127.0.0.1:9/.insteadOf",
  GIT_CONFIG_VALUE_0: "https://github.com/",
  GIT_CONFIG_KEY_1: "url.https://127.0.0.1:9/.insteadOf",
  GIT_CONFIG_VALUE_1: "ssh://git@github.com/",
  GIT_CONFIG_KEY_2: "url.https://127.0.0.1:9/.insteadOf",
  GIT_CONFIG_VALUE_2: "git://github.com/",
  GIT_CONFIG_KEY_3: "url.https://127.0.0.1:9/.insteadOf",
  GIT_CONFIG_VALUE_3: "git@github.com:",
} satisfies Readonly<Record<string, string>>

export interface IsolationPaths {
  readonly homeVibest: string
  readonly primaryCheckout?: string
  readonly repoRoot: string
  readonly scratchpad?: string
  readonly projectDir?: string
}

export const isolationDeny = (paths: IsolationPaths): ReadonlyArray<string> => {
  const deny = [paths.homeVibest, paths.repoRoot]

  if (paths.primaryCheckout !== undefined && paths.primaryCheckout !== "") deny.push(paths.primaryCheckout)

  if (paths.scratchpad !== undefined && paths.scratchpad !== "") deny.push(paths.scratchpad)

  if (paths.projectDir !== undefined && paths.projectDir !== "") deny.push(paths.projectDir)

  return deny
}

const gitCommonDir = (env: NodeJS.ProcessEnv): Promise<{ readonly code: number; readonly stdout: string }> =>
  new Promise((resolve) => {
    const child = childProcess.spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const out: Array<Buffer> = []
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk))

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        void 0
      }
    }, 5_000)

    const finish = (code: number) => {
      clearTimeout(timer)
      resolve({ code, stdout: Buffer.concat(out).toString("utf8") })
    }

    child.on("error", () => finish(1))
    child.on("close", (code) => finish(code ?? 1))
  })

const canonical = (dir: string): Promise<string> => fs.realpath(dir).catch(() => path.resolve(dir))

export const isolationProfile = async (env: NodeJS.ProcessEnv): Promise<string> => {
  const common = await gitCommonDir(env)
  const primary = common.code === 0 ? path.dirname(common.stdout.trim()) : undefined

  const deny = isolationDeny({
    homeVibest: path.join(os.homedir(), ".vibest"),
    ...(primary !== undefined && primary !== path.parse(primary).root && { primaryCheckout: primary }),
    repoRoot: REPO_ROOT,
    ...(process.env.VIBEST_SCRATCHPAD_DIR !== undefined &&
      process.env.VIBEST_SCRATCHPAD_DIR !== "" && { scratchpad: process.env.VIBEST_SCRATCHPAD_DIR }),
    ...(process.env.VIBEST_PROJECT_DIR !== undefined &&
      process.env.VIBEST_PROJECT_DIR !== "" && { projectDir: process.env.VIBEST_PROJECT_DIR }),
  })

  const denied: Array<string> = []

  for (const dir of deny) denied.push(await canonical(dir))

  return seatbeltProfile(denied, [await canonical(path.join(REPO_ROOT, "packages/cli/dist"))])
}

const GRADER_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "LOGNAME", "SHELL", "PNPM_HOME"] as const

export const graderEnv = (host: Readonly<Record<string, string | undefined>>) =>
  Object.fromEntries([
    ["CI", "1"],
    ...GRADER_ENV_KEYS.flatMap((key) => {
      const value = host[key]

      return value === undefined || value === "" ? [] : [[key, value]]
    }),
  ])
