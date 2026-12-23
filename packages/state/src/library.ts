import { Text } from "@vibest/schema/text"

export const listLibrary = `set -e
[ -e "$1" ] || exit 0
cd "$1"
shift
for path do
  if [ -e "$path" ]; then
    if [ "$(uname)" = Darwin ]; then
      find "$path" -type d -exec stat -f 'd %z %m %N' {} + -o -type f -exec stat -f 'f %z %m %N' {} +
    else
      find "$path" -type d -exec stat -c 'd %s %Y %n' {} + -o -type f -exec stat -c 'f %s %Y %n' {} +
    fi
  fi
done`

export interface LibraryEntry {
  readonly path: string
  readonly dir: boolean
  readonly size: number
  readonly modified: number
}

export const libraryEntries = (output: string): LibraryEntry[] =>
  output.split("\n").flatMap((line) => {
    const match = /^([df]) (\d+) (\d+) (.+)$/.exec(line)

    return match
      ? [{ path: match[4]!, dir: match[1] === "d", size: Number(match[2]), modified: Number(match[3]) * 1000 }]
      : []
  })

export const recentFiles = (entries: readonly LibraryEntry[]): LibraryEntry[] =>
  Text.cap(
    entries.filter((e) => !e.dir).sort((a, b) => b.modified - a.modified),
    5,
  ).shown

export const folderKey = (path: string) => `library:${path}`

export type LibraryColumn = "name" | "size" | "modified"

export interface LibrarySort {
  readonly column: LibraryColumn
  readonly descending: boolean
}

export const sortBy = (sort: LibrarySort, column: LibraryColumn): LibrarySort => ({
  column,
  descending: sort.column === column ? !sort.descending : column !== "name",
})

export const libraryRows = (
  entries: readonly LibraryEntry[],
  expanded: ReadonlySet<string>,
  { column, descending }: LibrarySort,
) => {
  const children = new Map<string, LibraryEntry[]>()

  for (const entry of entries) {
    const parent = entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/")))
    const list = children.get(parent) ?? []
    list.push(entry)
    children.set(parent, list)
  }

  const rows: LibraryEntry[] = []

  const visit = (path: string): void => {
    const list = children.get(path) ?? []
    list.sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1
      const delta = column === "name" || (column === "size" && a.dir) ? 0 : a[column] - b[column]

      return (descending ? -1 : 1) * (delta || a.path.localeCompare(b.path))
    })

    for (const entry of list) {
      rows.push(entry)

      if (entry.dir && expanded.has(folderKey(entry.path))) visit(entry.path)
    }
  }

  visit("")

  return rows
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export const modifiedDate = (time: number): string => {
  const date = new Date(time)

  return `${months[date.getMonth()]} ${date.getDate()}`
}

export const fileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  const unit = bytes < 1024 ** 2 ? 1 : bytes < 1024 ** 3 ? 2 : 3

  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${["B", "KB", "MB", "GB"][unit]}`
}
