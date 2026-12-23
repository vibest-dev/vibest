export interface FileChange {
  readonly path: string
  readonly patch: string
  readonly overwrites?: true
}

const linesOf = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"))

const diffOf = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => {
  const same = Array.from({ length: before.length + 1 }, () => Array.from({ length: after.length + 1 }, () => 0))

  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      same[i]![j] = before[i] === after[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!)

  const lines: Array<string> = []
  let i = 0
  let j = 0

  while (i < before.length || j < after.length) {
    if (i < before.length && before[i] === after[j]) {
      lines.push(` ${before[i++]}`)
      j++
    } else if (j === after.length || (i < before.length && same[i + 1]![j]! >= same[i]![j + 1]!))
      lines.push(`-${before[i++]}`)
    else lines.push(`+${after[j++]}`)
  }

  return lines
}

export interface Hunk {
  readonly oldStart: number
  readonly oldLines: number
  readonly newStart: number
  readonly newLines: number
  readonly lines: ReadonlyArray<string>
}

export const patchOf = (path: string, hunks: ReadonlyArray<Hunk>, created = false) =>
  [
    `--- ${created ? "/dev/null" : path}`,
    `+++ ${path}`,
    ...hunks.flatMap((hunk) => [
      `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      ...hunk.lines,
    ]),
  ].join("\n")

export const replacing = (before: string, after: string): Hunk => {
  const old = linesOf(before)
  const now = linesOf(after)

  return {
    oldStart: old.length === 0 ? 0 : 1,
    oldLines: old.length,
    newStart: now.length === 0 ? 0 : 1,
    newLines: now.length,
    lines: diffOf(old, now),
  }
}

export const creating = (path: string, content: string): FileChange => ({
  path,
  patch: patchOf(path, [replacing("", content)], true),
})

export const overwriting = (path: string, content: string): FileChange => ({
  path,
  patch: patchOf(path, [replacing("", content)]),
  overwrites: true,
})

export const countsOf = ({ patch, overwrites }: FileChange) => {
  const lines = patch.slice(patch.indexOf("@@")).split("\n")

  return {
    added: lines.filter((line) => line.startsWith("+")).length,
    removed: lines.filter((line) => line.startsWith("-")).length,
    ...(overwrites && { removedUnknown: overwrites }),
  }
}
