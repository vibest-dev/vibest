/** The default branch of origin, else its main, else local main, which is as old as the last pull. */
export const BASE_REFS = ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/heads/main"]

const shortRef = (ref: string): string => ref.replace(/^refs\/(heads|remotes)\//, "")

export const compareBase = (forEachRef: string): string | null => {
  const refs = new Map(
    forEachRef
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name = "", target = ""] = line.split("\t")

        return [name, target] as const
      }),
  )

  const base = refs.get(BASE_REFS[0]!) || BASE_REFS.slice(1).find((ref) => refs.has(ref))

  return base ? shortRef(base) : null
}
