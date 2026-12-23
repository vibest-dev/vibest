import { Text } from "@vibest/schema/text"

export interface Entry {
  readonly name: string
  readonly dir: boolean
}

export const PER_FOLDER = 500
export const TOTAL = 5000
export const REPO_FILES_LIMIT = 4000

export const folderEntries = (listing: string): Entry[] => {
  const fields = listing.split("\0")
  const out: Entry[] = []

  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1]!, dir: fields[i] === "d" })

  return out
}

export interface Marks {
  readonly marks: Record<string, string>
  readonly more: number
}

export const fileMarks = (top: string, status: string): Marks => {
  const marks: Record<string, string> = {}
  const { shown, more } = Text.cap(status.split("\0").filter(Boolean), TOTAL)

  for (const entry of shown) {
    const xy = entry.slice(0, 2)
    marks[`${top.trim()}/${entry.slice(3)}`] =
      xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M"
  }

  return { marks, more }
}

export interface RepoFiles {
  readonly files: string[]
  readonly more: number
}

const listed = (files: string[]): RepoFiles => {
  const { shown, more } = Text.cap(files, REPO_FILES_LIMIT)

  return { files: shown, more }
}

export const trackedFiles = (listing: string): RepoFiles => listed(listing.split("\0").filter(Boolean))

export const foundFiles = (listing: string): RepoFiles =>
  listed(
    listing
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  )
