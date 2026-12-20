import { harnessProblem } from "@vibest/state/harness-list"
import type { VibestHarness } from "@vibest/state/vibest-model"

export const usable = (harness: VibestHarness): boolean => harnessProblem(harness.availability) === ""

export const chosenHarness = (harnesses: readonly VibestHarness[], picked: string | null): VibestHarness | null =>
  harnesses.find((h) => h.id === picked && usable(h)) ?? harnesses.find(usable) ?? null

export const shortPath = (directory: string, home: string): string =>
  home !== "" && (directory === home || directory.startsWith(`${home}/`))
    ? `~${directory.slice(home.length)}`
    : directory

export const switchDraft = (drafts: Map<string, string>, from: string | null, current: string, to: string): string => {
  if (from !== null) drafts.set(from, current)

  return drafts.get(to) ?? ""
}

export const firstPrompt = (text: string): string => text.trim()
