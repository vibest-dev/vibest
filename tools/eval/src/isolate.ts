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

const GRADER_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "LOGNAME", "SHELL", "PNPM_HOME"] as const

export const graderEnv = (host: Readonly<Record<string, string | undefined>>) =>
  Object.fromEntries([
    ["CI", "1"],
    ...GRADER_ENV_KEYS.flatMap((key) => {
      const value = host[key]

      return value === undefined || value === "" ? [] : [[key, value]]
    }),
  ])
