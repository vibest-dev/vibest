export const tabSeen = (
  widths: readonly number[],
  at: number,
  gap: number,
  offset: number,
  viewport: number,
): boolean => {
  const width = widths[at]

  if (width === undefined || viewport === 0) return true

  const left = widths.slice(0, at).reduce((sum, each) => sum + each + gap, 0)

  return left >= offset - 1 && left + width <= offset + viewport + 1
}

export const countPlace = (open: boolean, seen: boolean): "attention" | "overview" =>
  open && seen ? "attention" : "overview"
