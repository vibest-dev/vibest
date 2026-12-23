export const BASE_REFS = ["refs/heads/main", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]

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

  if (refs.has(BASE_REFS[0]!)) return shortRef(BASE_REFS[0]!)

  const remoteDefault = refs.get(BASE_REFS[1]!)

  if (remoteDefault) return shortRef(remoteDefault)

  return refs.has(BASE_REFS[2]!) ? shortRef(BASE_REFS[2]!) : null
}
