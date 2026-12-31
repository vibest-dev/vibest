export const sidebarRevealIndex = (rowCount: number, activeRow: number, spaceActiveAt: number): number => {
  if (activeRow >= 0) return 1 + activeRow

  if (spaceActiveAt < 0) return -1

  return 1 + Math.max(1, rowCount) + 1 + spaceActiveAt
}
