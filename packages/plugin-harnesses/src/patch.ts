import { Schema } from "effect"

export const Hunk = Schema.Struct({
  oldStart: Schema.Int,
  oldLines: Schema.Int,
  newStart: Schema.Int,
  newLines: Schema.Int,
  lines: Schema.Array(Schema.String),
})

export type Hunk = typeof Hunk.Type

export interface FileChange {
  readonly path: string
  readonly hunks: ReadonlyArray<Hunk>
  readonly created?: boolean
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

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export const hunksOf = (patch: string): ReadonlyArray<Hunk> => {
  const hunks: Array<Hunk & { readonly lines: Array<string> }> = []

  for (const line of patch.replace(/\n$/, "").split("\n")) {
    const head = HUNK.exec(line)

    if (head === null) hunks.at(-1)?.lines.push(line)
    else
      hunks.push({
        oldStart: Number(head[1]),
        oldLines: Number(head[2] ?? 1),
        newStart: Number(head[3]),
        newLines: Number(head[4] ?? 1),
        lines: [],
      })
  }

  return hunks
}

export const patchOf = ({ path, hunks, created }: FileChange) =>
  [
    `--- ${created === true ? "/dev/null" : path}`,
    `+++ ${path}`,
    ...hunks.flatMap((hunk) => [
      `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      ...hunk.lines,
    ]),
  ].join("\n")

export const countsOf = ({ hunks }: FileChange) => {
  const lines = hunks.flatMap((hunk) => hunk.lines)

  return {
    added: lines.filter((line) => line.startsWith("+")).length,
    removed: lines.filter((line) => line.startsWith("-")).length,
  }
}
