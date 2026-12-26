export const quantile = (xs: ReadonlyArray<number>, p: number) => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const rank = (p / 100) * (s.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)

  return s[lo]! * (1 - (rank - lo)) + s[hi]! * (rank - lo)
}

export const median = (xs: ReadonlyArray<number>) => quantile(xs, 50)

export const spread = (xs: ReadonlyArray<number>) => {
  if (xs.length === 0) return { min: 0, max: 0, median: 0 }
  const s = [...xs].sort((a, b) => a - b)

  return { min: s[0]!, max: s[s.length - 1]!, median: quantile(s, 50) }
}

export const mib = (bytes: number) => Math.round((bytes / 1_048_576) * 10) / 10
