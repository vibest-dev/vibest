import { CONTENT_LIMIT, contentMatches, type ContentMatches } from "@vibest/state/content-search"

export type Run = (
  command: string,
  args: string[],
  options: { cwd: string; on: string | null },
) => Promise<{ code: number; stdout: string; stderr: string }>

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"]

const SEARCH = `export words="$1"; shift
exec 3>&1
status=$(exec 4>&1; { (
if [ "$1" = . ] && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  exec git ${READ.join(" ")} grep --untracked --exclude-standard --no-color -IinFz -e "$words" -- .
fi
exec find "$@" \\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -exec sh -c 'exec grep -IHinF --null -e "$words" "$@"' grep {} +
); echo $? >&4; } | head -n ${CONTENT_LIMIT + 1} >&3)
exit "$status"`

export const searchContents = async (
  run: Run,
  cwd: string,
  on: string | null,
  query: string,
  roots?: readonly string[],
): Promise<ContentMatches> => {
  const r = await run("sh", ["-c", SEARCH, "search", query, ...(roots ?? ["."])], { cwd, on })

  if (!roots && r.stdout === "" && r.stderr !== "") throw new Error(r.stderr.trim())

  const found = contentMatches(r.stdout, query)

  if (r.code !== 0 && r.code !== 1 && !found.more) throw new Error("Cannot search this folder")

  return found
}
