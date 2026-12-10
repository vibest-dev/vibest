import path from "node:path"

const repoDir = path.resolve(import.meta.dir, "../../..")

export const skillFiles = (): ReadonlyArray<{ readonly rel: string; readonly file: string }> => {
  const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", "skills"], { cwd: repoDir })

  if (listed.exitCode !== 0) throw new Error(`git ls-files skills failed: ${listed.stderr.toString()}`)

  return listed.stdout
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((f) => ({ rel: path.posix.relative("skills", f), file: path.join(repoDir, f) }))
}
