const quoted = (value: string): string => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`

export const seatbeltProfile = (deny: ReadonlyArray<string>, allow: ReadonlyArray<string>): string => {
  const lines = ["(version 1)", "(allow default)"]

  for (const dir of deny) lines.push(`(deny file-read* (subpath ${quoted(dir)}))`)

  for (const dir of allow) lines.push(`(allow file-read* (subpath ${quoted(dir)}))`)

  return `${lines.join("\n")}\n`
}
