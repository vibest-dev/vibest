import { MODS_OUTDATED, NOT_CONNECTED } from "@vibest/state/vibest-model"

export type InTheMiddle = "terminal" | "page" | "loading" | "nothing"

export interface FirstStartFacts {
  readonly note: string
  readonly installed: boolean | null
  readonly talked: boolean | null
  readonly usedBefore: boolean
  readonly projects: number
  readonly middle: InTheMiddle
  readonly hub: boolean
}

export type VibestIs = "waiting" | "looking" | "stopped" | "missing" | "mismatched" | "ready"

export type FirstPage = Exclude<VibestIs, "ready"> | "folder" | "last-project"

export interface FirstStart {
  readonly vibest: VibestIs
  readonly popup: boolean
  readonly page: FirstPage | null
  readonly pageBelowHub: FirstPage | null
}

const vibestIs = ({ note, installed }: FirstStartFacts): VibestIs => {
  if (note === "") return "ready"

  if (note === MODS_OUTDATED) return "mismatched"

  if (note !== NOT_CONNECTED) return "waiting"

  return installed === null ? "looking" : installed ? "stopped" : "missing"
}

const pageFor = (vibest: VibestIs, { middle, projects }: FirstStartFacts): FirstPage | null => {
  if (middle === "terminal") return null

  if (middle === "loading") return "waiting"

  if (vibest === "ready") return middle === "page" ? null : projects === 0 ? "folder" : "last-project"

  return vibest === "waiting" && middle === "page" ? null : vibest
}

const popupFor = (vibest: VibestIs, { talked, usedBefore }: FirstStartFacts): boolean => {
  if (vibest === "ready") return talked === false

  return (vibest === "looking" || vibest === "stopped" || vibest === "missing") && !usedBefore
}

export const firstStart = (facts: FirstStartFacts): FirstStart => {
  const vibest = vibestIs(facts)
  const page = pageFor(vibest, facts)

  return {
    vibest,
    popup: popupFor(vibest, facts),
    page: facts.hub ? null : page,
    pageBelowHub: facts.hub ? page : null,
  }
}

const says = (vibest: VibestIs, page: FirstPage | null): boolean => page === vibest && vibest !== "waiting"

export const pageSaysNote = ({ vibest, page }: FirstStart): boolean => says(vibest, page)

export const noteLeadsToPage = ({ vibest, pageBelowHub }: FirstStart): boolean => says(vibest, pageBelowHub)
