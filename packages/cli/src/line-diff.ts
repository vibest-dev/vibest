export const lineDiff = (before: string, after: string) => {
  const a = before === "" ? [] : before.replace(/\n$/, "").split("\n")
  const b = after.replace(/\n$/, "").split("\n")
  const common = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0))

  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)

  const lines: Array<string> = []
  let i = 0
  let j = 0

  while (i < a.length || j < b.length)
    if (i < a.length && j < b.length && a[i] === b[j]) lines.push(` ${a[i++]}`)
    else if (j < b.length && (i === a.length || common[i]![j + 1]! >= common[i + 1]![j]!)) lines.push(`+${b[j++]}`)
    else lines.push(`-${a[i++]}`)

  return lines
}
