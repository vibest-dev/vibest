import path from "node:path"

const skills = path.dirname(require.resolve("@vibest/skills/package.json"))

export const skillFiles = (): ReadonlyArray<{ readonly rel: string; readonly file: string }> => {
  const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", "."], { cwd: skills })

  if (listed.exitCode !== 0) throw new Error(`git ls-files skills failed: ${listed.stderr.toString()}`)

  return listed.stdout
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((rel) => ({ rel, file: path.join(skills, rel) }))
}
