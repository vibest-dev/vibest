import childProcess from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { dist } from "@vibest/cli/workspace"
import { Predicate } from "effect"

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

const directoryOf = (text: string): string | undefined => {
  const info: unknown = JSON.parse(text)

  return Predicate.hasProperty(info, "directory") && Predicate.isString(info.directory) ? info.directory : undefined
}

const callerProjectFolder = (caller: NodeJS.ProcessEnv): Promise<string | undefined> =>
  new Promise((resolve, reject) => {
    if (caller.VIBEST_SESSION_ID === undefined || caller.VIBEST_SESSION_ID === "") return resolve(undefined)

    const child = childProcess.spawn(caller.VIBEST_CLI_PATH || "vibest", ["api", "project.current"], {
      env: caller,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const out: Array<Buffer> = []
    const err: Array<Buffer> = []

    const refuse = (reason: string) =>
      reject(new Error(`isolation needs the calling session's project folder: vibest api project.current ${reason}`))

    child.stdout.on("data", (chunk: Buffer) => out.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk))
    child.on("error", (error) => refuse(`could not run: ${error.message}`))
    child.on("close", (code) => {
      const directory = code === 0 ? directoryOf(Buffer.concat(out).toString("utf8")) : undefined

      if (directory !== undefined) return resolve(directory)
      refuse(
        `exited ${code}: ${Buffer.concat(err).toString("utf8").trim() || Buffer.concat(out).toString("utf8").trim()}`,
      )
    })
  })

const canonical = (dir: string): Promise<string> => fs.realpath(dir).catch(() => path.resolve(dir))

export const isolationProfile = async (
  env: NodeJS.ProcessEnv,
  caller: NodeJS.ProcessEnv = process.env,
): Promise<string> => {
  const common = await gitCommonDir(env)
  const primary = common.code === 0 ? path.dirname(common.stdout.trim()) : undefined
  const projectDir = await callerProjectFolder(caller)

  const deny = isolationDeny({
    homeVibest: path.join(os.homedir(), ".vibest"),
    ...(primary !== undefined && primary !== path.parse(primary).root && { primaryCheckout: primary }),
    repoRoot: REPO_ROOT,
    ...(projectDir !== undefined && {
      projectDir,
      scratchpad: path.join(os.tmpdir(), `vibest-${os.userInfo().uid}`, path.basename(projectDir), "scratchpad"),
    }),
  })

  const denied: Array<string> = []

  for (const dir of deny) denied.push(await canonical(dir))

  return seatbeltProfile(denied, [await canonical(dist)])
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
