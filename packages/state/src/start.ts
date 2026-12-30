import { harnessProblem } from "./harness-list.ts"
import type { StartTask } from "./project-page.ts"
import type { VibestHarness } from "./vibest-model.ts"

export const issueTask = (number: number, title: string): Pick<StartTask, "name" | "words"> => ({
  name: `I-${number} ${title}`,
  words: `Work on I-${number}: ${title}\n`,
})

export const pullTask = (number: string | number, title: string, branch: string): StartTask => ({
  name: `#${number} ${title}`,
  words: `Work on pull request #${number}: ${title}\nStart from its branch, ${branch}, in a worktree of its own.\n`,
})

export const branchTask = (branch: string): StartTask => ({
  name: branch,
  words: `Work on the branch ${branch}, in a worktree of its own.\n`,
})

export const withTask = (draft: string, before: string | null, task: string): string => {
  const typed = (before === null ? draft : draft.replace(before.trimEnd(), "")).trim()

  return typed === "" ? task : `${typed}\n\n${task}`
}

export const stillNames = (text: string, task: StartTask): boolean => {
  const what = task.name.split(" ")[0]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

  return new RegExp(`(?<![A-Za-z0-9-])${what}(?![A-Za-z0-9-])`).test(text)
}

export const usable = (harness: VibestHarness): boolean => harnessProblem(harness.availability) === ""

export const chosenHarness = (harnesses: readonly VibestHarness[], picked: string | null): VibestHarness | null =>
  harnesses.find((h) => h.id === picked && usable(h)) ?? harnesses.find(usable) ?? null

export const chosenRole = <Role extends { readonly agentId: string }>(
  roles: readonly Role[],
  picked: string | null,
): Role | null => roles.find((role) => role.agentId === picked) ?? roles[0] ?? null

export const shortPath = (directory: string, home: string): string =>
  home !== "" && (directory === home || directory.startsWith(`${home}/`))
    ? `~${directory.slice(home.length)}`
    : directory

export const switchDraft = (drafts: Map<string, string>, from: string | null, current: string, to: string): string => {
  if (from !== null) drafts.set(from, current)

  return drafts.get(to) ?? ""
}

export const firstPrompt = (text: string): string => text.trim()

export interface StartRow {
  readonly enabled: boolean
  readonly hint: string
}

export const harnessRows = (harnesses: readonly VibestHarness[]): (StartRow & { readonly harness: string })[] => {
  let shortcut = 0

  return harnesses.map((harness) => {
    const problem = harnessProblem(harness.availability)
    const enabled = problem === ""

    if (enabled) shortcut += 1

    return { harness: harness.id, enabled, hint: enabled ? (shortcut <= 9 ? String(shortcut) : "") : problem }
  })
}

export const agentRows = <Agent extends { readonly installed: boolean }>(
  known: readonly Agent[],
  failed: boolean,
): (StartRow & { readonly agent: Agent })[] => {
  const installed = known.filter((agent) => agent.installed)
  const chosen = failed ? installed : [...installed, ...known.filter((agent) => !agent.installed).slice(0, 2)]
  let shortcut = 0

  return chosen.map((agent) => {
    if (agent.installed) shortcut += 1

    return {
      agent,
      enabled: agent.installed,
      hint: agent.installed ? (shortcut <= 9 ? String(shortcut) : "") : "not installed",
    }
  })
}

export const nextMenuHover = (
  ids: readonly string[],
  current: string | null,
  direction: "up" | "down",
): string | null => {
  if (ids.length === 0) return null

  const index = current === null ? -1 : ids.indexOf(current)

  if (index === -1) return direction === "down" ? (ids[0] ?? null) : (ids.at(-1) ?? null)

  const next = (index + (direction === "down" ? 1 : ids.length - 1)) % ids.length

  return ids[next] ?? null
}
