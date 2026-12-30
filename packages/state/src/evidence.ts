import { githubPull } from "./github-pull.ts"
import { artifactRelPath } from "./panel-data.ts"
import { type FileIssue, fileName } from "./panel-file.ts"
import type { VibestIssue } from "./project-focus.ts"
import type { PullRow } from "./pulls.ts"

export type EvidenceKind =
  | { readonly kind: "pull"; readonly url: string; readonly repository: string; readonly number: number }
  | { readonly kind: "document"; readonly path: string; readonly artifact: boolean }
  | { readonly kind: "picture"; readonly path: string; readonly artifact: boolean }

export interface Evidence {
  readonly kind: EvidenceKind
  readonly label: string
  readonly detail: string
  readonly id: string
  readonly issue: FileIssue | null
}

const PICTURES = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"])
const DOCUMENTS = new Set(["md", "markdown", "mdx", "txt", "html", "htm", "pdf", "json", "csv"])
const TOKEN_BORDER = /[\s（）【】《》「」“”‘’，。；：！？、]+/

const extension = (path: string): string | null => {
  const name = fileName(path)
  const dot = name.lastIndexOf(".")

  if (dot < 0 || dot === name.length - 1) return null

  return name.slice(dot + 1).toLowerCase()
}

export const isPicturePath = (path: string): boolean => {
  const ext = extension(path)

  return ext !== null && PICTURES.has(ext)
}

const isDocumentPath = (path: string): boolean => {
  const ext = extension(path)

  return ext !== null && DOCUMENTS.has(ext)
}

const cleanPath = (raw: string): string => {
  let path = raw.trim()

  if (path.startsWith("file://")) path = path.slice("file://".length)
  else if (path.startsWith("file:")) path = path.slice("file:".length)
  else if (path.startsWith("doc:")) path = path.slice("doc:".length)

  const hash = path.indexOf("#")

  if (hash >= 0) path = path.slice(0, hash)

  return path.replace(/^(?:\.\/)+/, "")
}

const dedupKey = (path: string, artifact: boolean): string =>
  `${artifact ? "artifact" : "file"}:${path.replace(/^(?:\.\/)+/, "").toLowerCase()}`

const trimToken = (raw: string): string => raw.replace(/^[`()[\]{}<>"',;:!?.]+|[`()[\]{}<>"',;:!?.]+$/g, "")

const issueRefOf = (environmentId: string, issue: VibestIssue): FileIssue => ({
  issueId: issue.issueId,
  number: issue.number,
  environmentId,
})

export const sameEvidenceKind = (a: EvidenceKind, b: EvidenceKind): boolean => {
  if (a.kind !== b.kind) return false

  if (a.kind === "pull" && b.kind === "pull") {
    return a.number === b.number && a.repository.toLowerCase() === b.repository.toLowerCase()
  }

  if (a.kind !== "pull" && b.kind !== "pull") {
    return a.artifact === b.artifact && a.path.toLowerCase() === b.path.toLowerCase()
  }

  return false
}

export const extractEvidence = (
  environmentId: string,
  texts: readonly string[],
  issues: readonly VibestIssue[],
  knownPulls: readonly PullRow[],
): Evidence[] => {
  const pulls: Evidence[] = []
  const docs: Evidence[] = []
  const pics: Evidence[] = []
  const seenPulls = new Set<string>()
  const seenFiles = new Set<string>()

  const addPull = (url: string, repository: string, number: number, issue: FileIssue | null): void => {
    const key = `${repository.toLowerCase()}#${number}`

    if (seenPulls.has(key)) return

    seenPulls.add(key)

    const known = knownPulls.find(
      (row) => row.number === number && row.repository.toLowerCase() === repository.toLowerCase(),
    )

    pulls.push({
      kind: { kind: "pull", url, repository, number },
      label: known ? `#${number} ${known.title}` : `#${number}`,
      detail: known ? known.title : url,
      id: `pull-${repository.replaceAll("/", "-")}-${number}`,
      issue,
    })
  }

  const addFile = (rawPath: string, artifact: boolean, issue: FileIssue | null): void => {
    const clean = cleanPath(rawPath)

    if (clean === "") return

    const key = dedupKey(clean, artifact)

    if (seenFiles.has(key)) return

    seenFiles.add(key)
    const name = fileName(clean)
    const isPic = isPicturePath(clean)
    const detail = artifact ? `artifacts/${clean}` : clean
    const prefix = isPic ? "pic" : "doc"

    const item: Evidence = {
      kind: isPic ? { kind: "picture", path: clean, artifact } : { kind: "document", path: clean, artifact },
      label: name,
      detail,
      id: `${prefix}-${clean.replaceAll("/", "-")}`,
      issue,
    }

    if (isPic) pics.push(item)
    else docs.push(item)
  }

  for (const issue of issues) {
    const ref = issueRefOf(environmentId, issue)

    for (const reference of issue.artifacts) {
      const pull = githubPull(reference)

      if (pull !== null) {
        addPull(reference.trim(), pull.repository, Number(pull.number), ref)
      } else {
        const rel = artifactRelPath(reference)

        if (rel !== null) addFile(rel, true, ref)
      }
    }
  }

  const firstIssue = issues[0] ? issueRefOf(environmentId, issues[0]) : null

  for (const source of texts) {
    let at = 0

    for (;;) {
      const found = source.indexOf("](", at)

      if (found < 0) break

      const start = found + 2
      const end = source.indexOf(")", start)

      if (end < 0) break

      const target = source.slice(start, end).trim().split(/\s+/)[0] ?? ""
      const pull = githubPull(target)

      if (pull !== null) {
        addPull(target, pull.repository, Number(pull.number), firstIssue)
      } else if (
        target !== "" &&
        !target.startsWith("#") &&
        !target.startsWith("http://") &&
        !target.startsWith("https://") &&
        !target.startsWith("mailto:")
      ) {
        const cleaned = cleanPath(target)
        const rel = artifactRelPath(cleaned)

        if (rel !== null) {
          addFile(rel, true, firstIssue)
        } else if (isPicturePath(cleaned) || isDocumentPath(cleaned)) {
          addFile(cleaned, false, firstIssue)
        } else if (cleaned.startsWith("pull:")) {
          const num = Number(cleaned.slice("pull:".length))
          const row = Number.isInteger(num) ? knownPulls.find((each) => each.number === num) : undefined

          if (row) addPull(row.url, row.repository, row.number, firstIssue)
        }
      }

      at = end + 1
    }

    for (const raw of source.split(TOKEN_BORDER)) {
      const token = trimToken(raw)

      if (token === "") continue

      const pull = githubPull(token)

      if (pull !== null) {
        addPull(token, pull.repository, Number(pull.number), firstIssue)
        continue
      }

      if (token.startsWith("#") && /^#\d+$/.test(token)) {
        const num = Number(token.slice(1))
        const row = knownPulls.find((each) => each.number === num)

        if (row) addPull(row.url, row.repository, row.number, firstIssue)

        continue
      }

      const rel = artifactRelPath(token)

      if (rel !== null && (isPicturePath(rel) || isDocumentPath(rel))) addFile(rel, true, firstIssue)
    }
  }

  return [...pulls, ...docs, ...pics]
}
