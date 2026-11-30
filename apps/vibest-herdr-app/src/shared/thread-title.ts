import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"

import { projectName } from "./project-name.ts"

const leading = (s: string): string => s.replace(/^[^\p{L}\p{N}]+/u, "").trim()
const looksLikePath = (s: string): boolean => /^[~/]|^[A-Za-z]:\\/.test(s) || s.includes("@")

export const threadTitle = (tab: TabInfo, tabPanes: readonly PaneInfo[]): string => {
  if (tab.named) return tab.name
  const lead = tabPanes.find((p) => p.program?.agent) ?? tabPanes.find((p) => p.terminal) ?? tabPanes[0]
  const raw = (lead?.title ?? "").trim()
  const live = leading(raw)

  if (live && live !== lead?.terminal && !looksLikePath(raw) && live.toLowerCase() !== lead?.program?.key) return live

  return lead?.program?.agent ? lead.program.name : `Terminal ${tab.index}`
}

export const regularTabTitle = (space: SpaceInfo | undefined, tab: TabInfo, tabPanes: readonly PaneInfo[]): string => {
  if (tab.named) return tab.name

  const spaceLabel = space ? projectName(space.name) : ""

  if (space && space.tabs.length === 1 && spaceLabel !== "") return spaceLabel

  const title = threadTitle(tab, tabPanes)

  if (spaceLabel !== "" && title === `Terminal ${tab.index}`) return `${spaceLabel} · ${tab.index}`

  return title
}
