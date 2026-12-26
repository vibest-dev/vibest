import type { exec } from "herdr"

const HOOKS_TIMEOUT = 600_000

export const commitRefusal = async (
  run: typeof exec,
  { path, on }: { readonly path: string; readonly on: string | null },
  all: boolean,
  message: string,
): Promise<string | null> => {
  const git = (...args: string[]) => run("git", args, { cwd: path, on, timeout: HOOKS_TIMEOUT })
  const steps = [...(all ? [["add", "--all"]] : []), ["commit", `--message=${message}`]]

  for (const step of steps) {
    const { code, stdout, stderr } = await git(...step)

    if (code === 0) continue

    if (all) await git("reset", "--quiet", "--", ".")

    return stderr.trim() || stdout.trim()
  }

  return null
}
