import { fileName } from "./panel-file.ts"
import { shortPath } from "./start.ts"
import { trimmed } from "./worktrees.ts"

const allSlashes = (value: string): boolean => value.length > 0 && /^\/+$/.test(value)

export const normalizePath = (path: string): string => {
  const clean = trimmed(path)

  return clean === "" || allSlashes(clean) ? "/" : clean
}

export const baseName = (path: string): string => {
  const clean = trimmed(path)

  return clean === "" || allSlashes(clean) ? "/" : fileName(clean)
}

export const parentDir = (path: string): string => {
  const clean = trimmed(path)
  const at = clean.lastIndexOf("/")

  return at <= 0 ? "/" : clean.slice(0, at)
}

export const joinPath = (dir: string, name: string): string => {
  const leaf = name.replace(/^\/+/, "")
  const clean = trimmed(dir)

  return clean === "" || allSlashes(clean) ? `/${leaf}` : `${clean}/${leaf}`
}

export const displayPath = (path: string, home: string | null | undefined): string =>
  shortPath(path, home ? trimmed(home) : "")

export const fieldPrefix = (dir: string, home: string | null | undefined): string =>
  dir === "/" ? "/" : `${displayPath(dir, home)}/`

export const isForbiddenRoot = (path: string, home: string | null | undefined): boolean => {
  const norm = normalizePath(path)

  return norm === "/" || (home !== null && home !== undefined && home !== "" && norm === normalizePath(home))
}

const VALID_SCP = /^[A-Za-z0-9._-]+$/

export const isGitUrl = (text: string): boolean => {
  const t = text.trim()

  for (const scheme of ["https://", "http://", "ssh://", "git://"]) {
    if (t.startsWith(scheme)) {
      const rest = t.slice(scheme.length)
      const slash = rest.indexOf("/")

      if (slash <= 0) return false
      const host = rest.slice(0, slash)
      const path = rest.slice(slash + 1)

      return host.length > 0 && !/\s/.test(host) && path.length > 0 && !/\s/.test(path)
    }
  }

  const colon = t.indexOf(":")

  if (colon > 0) {
    const userHost = t.slice(0, colon)
    const path = t.slice(colon + 1)
    const at = userHost.indexOf("@")

    if (at > 0 && path.length > 0 && !/\s/.test(path)) {
      const user = userHost.slice(0, at)
      const host = userHost.slice(at + 1)

      return VALID_SCP.test(user) && VALID_SCP.test(host)
    }
  }

  return false
}

export const repoNameFromUrl = (text: string): string | null => {
  const t = text.trim()

  if (!isGitUrl(t)) return null

  const noSlash = t.replace(/\/+$/, "")
  const noGit = noSlash.endsWith(".git") ? noSlash.slice(0, -4) : noSlash
  const split = Math.max(noGit.lastIndexOf("/"), noGit.lastIndexOf(":"))
  const name = split >= 0 ? noGit.slice(split + 1) : noGit

  return name === "" || name === "." || name === ".." ? null : name
}

export const cloneErrorLine = (raw: string, url: string): string => {
  const trimmedRaw = raw.trim()
  const noStream = trimmedRaw.startsWith("event stream failed: ") ? trimmedRaw.slice(21) : trimmedRaw
  const prefix = `git clone ${url.trim()}: `
  const without = noStream.startsWith(prefix) ? noStream.slice(prefix.length) : noStream
  const lines = without.split("\n").map((line) => line.trim())

  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] !== "") return lines[i]!
  }

  return "Clone failed"
}

export const rootPrefix = (path: string, home: string | null | undefined): "h:" | "d:" => {
  if (!home) return "d:"

  const clean = home.replace(/\/+$/, "")

  return path === clean || path.startsWith(`${clean}/`) ? "h:" : "d:"
}

export const treeKey = (path: string, home: string | null | undefined): string => {
  const norm = normalizePath(path)

  return `${rootPrefix(norm, home)}${norm}`
}

export const rowPath = (key: string): string => (key.length >= 2 ? key.slice(2) : key)

export const rowRoot = (key: string): string => (key.length >= 2 ? key.slice(0, 2) : "d:")

export const ancestorDirs = (dir: string, home: string | null | undefined): string[] => {
  const norm = normalizePath(dir)
  const start = rootPrefix(norm, home) === "h:" && home ? normalizePath(home) : "/"
  const out = [start]

  const rest =
    start === "/"
      ? norm.replace(/^\/+/, "")
      : norm.startsWith(start)
        ? norm.slice(start.length).replace(/^\/+/, "")
        : ""

  let cur = start

  for (const seg of rest.split("/")) {
    if (!seg) continue
    cur = joinPath(cur, seg)
    out.push(cur)
  }

  return out
}

export const projectParents = (projectDirs: readonly string[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []

  for (const dir of projectDirs) {
    const parent = parentDir(dir)

    if (!seen.has(parent)) {
      seen.add(parent)
      out.push(parent)
    }
  }

  return out
}
