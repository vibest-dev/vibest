import type { Project } from "@vibest/schema/project"
import { type AttentionLink, attentionLinks } from "@vibest/state/attention-links"
import type { FileIssue, PanelFile } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import { environmentDown, type IssueUpdate, type VibestState } from "@vibest/state/vibest-model"
import { placeForMember } from "@vibest/state/worktrees"

export interface ParsedFileTarget {
  readonly barePath: string
  readonly lineStart: number | null
}

export type AttentionFilePlan =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable"; readonly why: string }
  | { readonly kind: "missing"; readonly why: string }
  | {
      readonly kind: "probe"
      readonly on: string | null
      readonly roots: readonly string[]
      readonly candidates: readonly string[]
      readonly lineStart: number | null
      readonly projectDir: string | null
      readonly groupLabel: string
    }

export type ResolvedAttentionFile =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly file: PanelFile; readonly lineStart: number | null }
  | { readonly kind: "missing"; readonly why: string }
  | { readonly kind: "unavailable"; readonly why: string }

export const FIND_CONFINED_SCRIPT = [
  "export LC_ALL=C; set -f; nl='\n'",
  'real_dir() { (cd -P -- "$1" 2>/dev/null && pwd -P); }',
  'real_path() { p=$1; i=0; while [ $i -lt 40 ]; do i=$((i + 1)); case $p in -*) p="./$p" ;; esac; d=$(dirname -- "$p"); b=$(basename -- "$p"); if [ "$b" = "/" ] || [ "$b" = "." ] || [ "$b" = ".." ]; then real_dir "$p"; return $?; fi; rd=$(real_dir "$d") || return 1; case $rd in /) p="/$b" ;; *) p="$rd/$b" ;; esac; if [ -L "$p" ]; then t=$(readlink "$p") || return 1; case $t in /*) p=$t ;; *) p="$rd/$t" ;; esac; else printf \'%s\\n\' "$p"; return 0; fi; done; return 1; }',
  'roots=""; while [ $# -gt 0 ]; do a=$1; shift; [ "$a" = "--" ] && break; r=$(real_dir "$a") || continue; roots="${roots}${r}${nl}"; done',
  'inside() { old_ifs=$IFS; IFS=$nl; for r in $roots; do IFS=$old_ifs; case $r in /) case $1 in /*) [ "$1" != "/" ] && return 0 ;; esac ;; *) case $1 in "${r%/}/"*) return 0 ;; esac ;; esac; done; IFS=$old_ifs; return 1; }',
  'n=0; for path do n=$((n + 1)); rp=$(real_path "$path") || continue; inside "$rp" || continue; if [ -d "$rp" ]; then kind=folder; elif [ -f "$rp" ]; then kind=file; else continue; fi; printf \'%s\\0%s\\0%s\' "$n" "$kind" "$rp"; exit 0; done; exit 3',
].join("\n")

export const parseFileTarget = (target: string): ParsedFileTarget => {
  const hashMatch = /^(.+)#L([1-9]\d*)(?:-L?[1-9]\d*)?$/.exec(target)

  if (hashMatch) return { barePath: hashMatch[1]!, lineStart: Number(hashMatch[2]!) }

  const colonMatch = /^(.+?):([1-9]\d*)(?:-[1-9]\d*)?(?::[1-9]\d*)?$/.exec(target)

  if (colonMatch) return { barePath: colonMatch[1]!, lineStart: Number(colonMatch[2]!) }

  return { barePath: target, lineStart: null }
}

export const exactMember = (group: ProjectGroup, environmentId: string, projectId: string): ProjectMember | undefined =>
  group.members.find(
    (member) => member.environmentId === environmentId && member.project.project.projectId === projectId,
  )

export const memberWorktreePlace = (group: ProjectGroup, environmentId: string, projectId: string) => {
  const member = exactMember(group, environmentId, projectId)

  return member ? placeForMember(group, member) : null
}

export const unavailableFolderReason = (state: VibestState, environmentId: string | undefined): string => {
  const down = environmentId !== undefined ? environmentDown(state, environmentId) : null

  if (down !== null) return down

  const invited = state.environments.find((each) => each.environmentId === environmentId && each.target.type === "iroh")

  return invited ? `Files are read over SSH; ${invited.name} has none` : "Folder unavailable"
}

const pushUnique = (list: string[], value: string | null | undefined): void => {
  if (!value) return

  const trimmed = value.replace(/\/+$/, "") || "/"

  if (!list.includes(trimmed)) list.push(trimmed)
}

export const attentionFilePlan = (
  state: VibestState,
  group: ProjectGroup | null,
  environmentId: string,
  projectId: string,
  sessionDir: string | null,
  target: string,
  readFolder: () => { readonly loading: boolean; readonly value: Project.Folder | null },
): AttentionFilePlan => {
  if (group === null) return { kind: "unavailable", why: "This project folder is not available." }

  const member = exactMember(group, environmentId, projectId)

  if (!member) return { kind: "unavailable", why: "This project folder is not available." }

  const down = environmentDown(state, member.environmentId)

  if (down !== null) return { kind: "unavailable", why: down }

  if (member.machine === undefined) {
    return { kind: "unavailable", why: unavailableFolderReason(state, member.environmentId) }
  }

  const folder = readFolder()

  if (folder.loading) return { kind: "loading" }

  const projectDir = folder.value?.directory ? folder.value.directory.replace(/\/+$/, "") : null
  const roots: string[] = []

  pushUnique(roots, projectDir)
  pushUnique(roots, sessionDir)
  pushUnique(roots, member.project.project.directory)

  const { barePath, lineStart } = parseFileTarget(target)

  if (roots.length === 0 || barePath === "" || barePath === "/") {
    return { kind: "missing", why: `Cannot find ${target}.` }
  }

  const candidates: string[] = []

  if (barePath.startsWith("/")) {
    candidates.push(barePath)
  } else {
    for (const root of roots) {
      const joined = root === "/" ? `/${barePath}` : `${root}/${barePath}`

      if (!candidates.includes(joined)) candidates.push(joined)
    }
  }

  return {
    kind: "probe",
    on: member.machine ?? null,
    roots,
    candidates,
    lineStart,
    projectDir,
    groupLabel: group.label,
  }
}

export const parseConfinedFileOutput = (
  stdout: string,
  target: string,
  on: string | null,
  projectDir: string | null,
  groupLabel: string,
  lineStart: number | null,
): ResolvedAttentionFile => {
  const parts = stdout.split("\0")

  if (parts.length < 3 || !parts[2]) return { kind: "missing", why: `Cannot find ${target}.` }

  const kind = parts[1]
  const realPath = parts[2]

  if (kind === "folder") return { kind: "missing", why: `${target} is a folder.` }

  const inProject =
    projectDir !== null && (realPath === projectDir || realPath.startsWith(`${projectDir.replace(/\/+$/, "")}/`))

  const file: PanelFile = inProject
    ? { path: realPath, on, project: { directory: projectDir, label: groupLabel } }
    : { path: realPath, on }

  return { kind: "ready", file, lineStart }
}

export const inPlaceAttentionLinks = (texts: readonly string[]): AttentionLink[] =>
  attentionLinks(texts).filter((link) => link.kind !== "web" && link.kind !== "page")

export const resolveIssueLink = (
  issues: readonly VibestIssue[],
  feedIssues: readonly IssueUpdate[],
  environmentId: string,
  projectId: string,
  link: AttentionLink,
): FileIssue | null => {
  if (link.kind !== "issue") return null

  const all: VibestIssue[] = [
    ...feedIssues.filter((update) => update.environmentId === environmentId && update.projectId === projectId),
    ...issues.filter((issue) => issue.projectId === projectId),
  ]

  const found =
    link.number !== undefined
      ? all.find((issue) => issue.number === link.number)
      : all.find((issue) => issue.issueId === link.target)

  return found ? { issueId: found.issueId, number: found.number, environmentId } : null
}

export const linkDisplayName = (
  link: AttentionLink,
  pulls: readonly PullRow[],
  issues: readonly VibestIssue[],
  feedIssues: readonly IssueUpdate[],
): string => {
  if (link.kind === "pull" && link.repository !== undefined && link.number !== undefined) {
    const repo = link.repository.toLowerCase()
    const known = pulls.find((row) => row.number === link.number && row.repository.toLowerCase() === repo)

    if (known) return `#${link.number} ${known.title}`
  }

  if (link.kind === "issue" && link.number === undefined) {
    const found =
      feedIssues.find((issue) => issue.issueId === link.target) ?? issues.find((issue) => issue.issueId === link.target)

    if (found) return `I-${found.number}`
  }

  return link.name
}
