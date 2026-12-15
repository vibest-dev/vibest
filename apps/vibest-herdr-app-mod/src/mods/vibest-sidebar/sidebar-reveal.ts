export const sidebarRevealIndex = (
  projectCount: number,
  linkCount: number,
  projectIndex: number,
  spaceActiveAt: number,
): number => {
  if (projectIndex >= 0) return 1 + projectIndex

  if (spaceActiveAt < 0) return -1

  const projectRows = projectCount === 0 ? 1 : projectCount

  return 1 + projectRows + linkCount + 1 + spaceActiveAt
}
