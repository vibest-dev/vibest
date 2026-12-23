export interface SpaceRow {
  readonly g: { readonly repo: string; readonly linked: boolean } | null
}

export type Nested<Row> = Row & { readonly tree: "├─" | "└─" | null }

export const spaceTree = <Row extends SpaceRow>(list: readonly Row[]): Nested<Row>[] => {
  const mains = new Set(list.flatMap(({ g }) => (g && !g.linked ? [g.repo] : [])))
  const nested = ({ g }: Row): boolean => g !== null && g.linked && mains.has(g.repo)
  const out: Nested<Row>[] = []
  const placed = new Set<string>()

  for (const row of list) {
    if (nested(row)) continue
    out.push({ ...row, tree: null })

    if (row.g === null || row.g.linked || placed.has(row.g.repo)) continue
    const { repo } = row.g
    placed.add(repo)
    const kids = list.filter((kid) => nested(kid) && kid.g?.repo === repo)

    for (const [n, kid] of kids.entries()) out.push({ ...kid, tree: n === kids.length - 1 ? "└─" : "├─" })
  }

  return out
}
