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
