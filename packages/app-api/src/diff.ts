export interface DiffLine {
  readonly kind: "added" | "removed" | "same" | "gap"
  readonly number: number | null
  readonly text: string
}

export interface DiffFile {
  readonly path: string
  readonly added: number
  readonly removed: number
  readonly lines: readonly DiffLine[]
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/

const pathOf = (header: string) => header.replace(/^\+\+\+ (?:b\/)?/, "").replace(/\t.*$/, "")

export const diffOf = (patch: string): readonly DiffFile[] => {
  const files: Array<{ path: string; added: number; removed: number; lines: DiffLine[] }> = []
  const rows = patch.split("\n")
  let before = 0
  let after = 0
  let inHunk = false

  for (const [n, row] of rows.entries()) {
    if (row.startsWith("--- ") && rows[n + 1]?.startsWith("+++ ")) {
      const name = pathOf(rows[n + 1]!)

      files.push({ path: name === "/dev/null" ? row.slice(4) : name, added: 0, removed: 0, lines: [] })
      inHunk = false
      continue
    }

    const file = files.at(-1)
    const hunk = HUNK.exec(row)

    if (file === undefined) continue

    if (hunk !== null) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      inHunk = true

      if (file.lines.length > 0 || before > 1) file.lines.push({ kind: "gap", number: null, text: hunk[3] ?? "" })
      continue
    }

    if (!inHunk) continue
    const text = row.slice(1)

    switch (row.charAt(0)) {
      case "+":
        file.lines.push({ kind: "added", number: after, text })
        file.added += 1
        after += 1
        break
      case "-":
        file.lines.push({ kind: "removed", number: before, text })
        file.removed += 1
        before += 1
        break
      case " ":
        file.lines.push({ kind: "same", number: after, text })
        before += 1
        after += 1
        break
      case "\\":
        break
      default:
        inHunk = false
    }
  }

  return files.filter(({ lines }) => lines.length > 0)
}
