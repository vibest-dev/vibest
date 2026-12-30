import { isImageFile } from "./file-meta.ts"
import { githubPull } from "./github-pull.ts"
import { artifactRelPath } from "./panel-data.ts"
import { fileName } from "./panel-file.ts"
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
}

const DOCUMENTS = new Set(["md", "markdown", "mdx", "txt", "html", "htm", "pdf", "json", "csv"])
const TOKEN_BORDER = /[\s（）【】《》「」“”‘’，。；：！？、]+/
const LINK_EDGE = /^[`()[\]{}<>"',;:!?.]+|[`()[\]{}<>"',;:!?.]+$/g

const isDocumentFile = (path: string): boolean => {
  const name = fileName(path).toLowerCase()
  const dot = name.lastIndexOf(".")

  return dot > 0 && DOCUMENTS.has(name.slice(dot + 1))
}

const cleanPath = (raw: string): string => {
  let path = raw.trim().replace(/^(?:file:\/\/|file:|doc:)/, "")
  const hash = path.indexOf("#")

  if (hash >= 0) path = path.slice(0, hash)

  return path.replace(/^(?:\.\/)+/, "")
}

export const sameEvidenceKind = (a: EvidenceKind, b: EvidenceKind): boolean => {
  if (a.kind !== b.kind) return false

  if (a.kind === "pull" && b.kind === "pull") {
    return a.number === b.number && a.repository.toLowerCase() === b.repository.toLowerCase()
  }

  return (
    a.kind !== "pull" && b.kind !== "pull" && a.artifact === b.artifact && a.path.toLowerCase() === b.path.toLowerCase()
  )
}

export const extractEvidence = (
  texts: readonly string[],
  issues: readonly VibestIssue[],
  knownPulls: readonly PullRow[],
): Evidence[] => {
  const pulls: Evidence[] = []
  const docs: Evidence[] = []
  const pics: Evidence[] = []
  const seenPulls = new Set<string>()
  const seenFiles = new Set<string>()

  const addPull = (url: string, repository: string, number: number): void => {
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
    })
  }

  const addFile = (rawPath: string, artifact: boolean): void => {
    const clean = cleanPath(rawPath)

    if (clean === "") return

    const key = `${artifact ? "artifact" : "file"}:${clean.toLowerCase()}`

    if (seenFiles.has(key)) return

    seenFiles.add(key)
    const pic = isImageFile(clean)

    const item: Evidence = {
      kind: pic ? { kind: "picture", path: clean, artifact } : { kind: "document", path: clean, artifact },
      label: fileName(clean),
      detail: artifact ? `artifacts/${clean}` : clean,
      id: `${pic ? "pic" : "doc"}-${clean.replaceAll("/", "-")}`,
    }

    if (pic) pics.push(item)
    else docs.push(item)
  }

  for (const issue of issues) {
    for (const reference of issue.artifacts) {
      const pull = githubPull(reference)

      if (pull !== null) {
        addPull(reference.trim(), pull.repository, Number(pull.number))
      } else {
        const rel = artifactRelPath(reference)

        if (rel !== null) addFile(rel, true)
      }
    }
  }

  for (const source of texts) {
    for (let at = 0; ;) {
      const found = source.indexOf("](", at)

      if (found < 0) break

      const end = source.indexOf(")", found + 2)

      if (end < 0) break

      const target =
        source
          .slice(found + 2, end)
          .trim()
          .split(/\s+/)[0] ?? ""

      const pull = githubPull(target)

      if (pull !== null) {
        addPull(target, pull.repository, Number(pull.number))
      } else if (target !== "" && !/^(?:#|https?:\/\/|mailto:)/.test(target)) {
        const cleaned = cleanPath(target)
        const rel = artifactRelPath(cleaned)

        if (rel !== null) addFile(rel, true)
        else if (isImageFile(cleaned) || isDocumentFile(cleaned)) addFile(cleaned, false)
        else if (cleaned.startsWith("pull:")) {
          const num = Number(cleaned.slice("pull:".length))
          const row = Number.isInteger(num) ? knownPulls.find((each) => each.number === num) : undefined

          if (row) addPull(row.url, row.repository, row.number)
        }
      }

      at = end + 1
    }

    for (const raw of source.split(TOKEN_BORDER)) {
      const token = raw.replace(LINK_EDGE, "")

      if (token === "") continue

      const pull = githubPull(token)

      if (pull !== null) {
        addPull(token, pull.repository, Number(pull.number))
        continue
      }

      if (/^#\d+$/.test(token)) {
        const row = knownPulls.find((each) => each.number === Number(token.slice(1)))

        if (row) addPull(row.url, row.repository, row.number)

        continue
      }

      const rel = artifactRelPath(token)

      if (rel !== null && (isImageFile(rel) || isDocumentFile(rel))) addFile(rel, true)
    }
  }

  return [...pulls, ...docs, ...pics]
}
