export const sidebarRevealIndex = (
  pinnedCount: number,
  rowCount: number,
  linkCount: number,
  activeRow: number,
  spaceActiveAt: number,
): number => {
  const headers = pinnedCount === 0 ? 1 : 2

  if (activeRow >= 0) return activeRow < pinnedCount ? 1 + activeRow : headers + activeRow

  if (spaceActiveAt < 0) return -1

  return headers + Math.max(1, pinnedCount + rowCount) + linkCount + 1 + spaceActiveAt
}
