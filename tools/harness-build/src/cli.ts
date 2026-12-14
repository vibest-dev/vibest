import childProcess from "node:child_process"
import path from "node:path"

export const workspaceCli = () => {
  const output = childProcess.execFileSync(
    "pnpm",
    ["--filter=@vibest/cli", "--fail-if-no-match", "list", "--depth=-1", "--json"],
    { cwd: import.meta.dirname, encoding: "utf8" },
  )

  const [cli]: Array<{ path: string; version: string }> = JSON.parse(output)

  if (!cli?.version || !cli.path) throw new Error("@vibest/cli has no workspace path or version")

  return {
    version: cli.version,
    binary: path.join(cli.path, "dist/vibest"),
    daemon: path.join(cli.path, "dist/vibestd"),
  }
}
