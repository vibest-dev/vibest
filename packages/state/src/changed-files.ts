export type FileStatus = "A" | "M" | "D" | "U"

export interface ChangedFile {
  readonly path: string
  readonly status: FileStatus
  readonly add: number
  readonly del: number
  readonly binary: boolean
  readonly fresh: boolean
}

const statusOf = (letter: string): FileStatus => (letter === "A" || letter === "D" || letter === "U" ? letter : "M")

export interface LineStat {
  readonly add: number
  readonly del: number
  readonly binary: boolean
}

const statOf = (a: string, d: string): LineStat => ({ add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" })

export const newFileStat = (numstat: string): LineStat => {
  const [a = "", d = ""] = numstat.split("\t")

  return statOf(a, d)
}

export const lineCounts = (listing: string): ReadonlyMap<string, number> =>
  new Map([...listing.matchAll(/(.+?):(\d+)\n/gs)].map(([, path = "", lines]) => [path, Number(lines)]))

export interface Untracked {
  readonly path: string
  readonly stat: LineStat
}

export const changedFiles = (nameStatus: string, numstat: string, untracked: readonly Untracked[]): ChangedFile[] => {
  const stats = new Map<string, LineStat>()

  for (const entry of numstat.split("\0")) {
    const [a = "", d = "", ...parts] = entry.split("\t")

    if (parts.length > 0) stats.set(parts.join("\t"), statOf(a, d))
  }

  const fields = nameStatus.split("\0")
  const files: ChangedFile[] = []

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!
    const stat = stats.get(path) ?? { add: 0, del: 0, binary: false }

    files.push({ path, status: statusOf(fields[i]!.charAt(0)), ...stat, fresh: false })
  }

  for (const { path, stat } of untracked) {
    files.push({ path, status: "A", ...stat, fresh: true })
  }

  return files.sort((a, b) => a.path.localeCompare(b.path))
}
