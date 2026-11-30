const SEMVER = /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/

const NUMERIC = /^\d+$/

export const firstVersion = (output: string) => SEMVER.exec(output)?.[0]

const compareIdentifiers = (left: string, right: string) => {
  const leftNumeric = NUMERIC.test(left)
  const rightNumeric = NUMERIC.test(right)

  if (leftNumeric && rightNumeric) return Number(left) - Number(right)

  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1

  return left < right ? -1 : left > right ? 1 : 0
}

const comparePrerelease = (left: string | undefined, right: string | undefined) => {
  if (left === right) return 0

  if (left === undefined) return 1

  if (right === undefined) return -1
  const a = left.split(".")
  const b = right.split(".")

  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareIdentifiers(a[i]!, b[i]!)

    if (order !== 0) return order
  }

  return a.length - b.length
}

export const compareVersions = (left: string, right: string) => {
  const a = SEMVER.exec(left)
  const b = SEMVER.exec(right)

  if (a === null || b === null) return 0

  for (const part of [1, 2, 3]) {
    const order = Number(a[part]) - Number(b[part])

    if (order !== 0) return order
  }

  return comparePrerelease(a[4], b[4])
}

export const isOutdated = (installed: string | undefined, min: string | undefined) =>
  installed !== undefined && min !== undefined && compareVersions(installed, min) < 0
