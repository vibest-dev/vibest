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
  readonly asked: boolean
}

export type VibestIs = "waiting" | "looking" | "stopped" | "missing" | "mismatched" | "ready"

export type FirstPage = Exclude<VibestIs, "ready"> | "folder" | "last-project"

export interface FirstStart {
  readonly vibest: VibestIs
  readonly popup: boolean
  readonly page: FirstPage | null
}

const vibestIs = ({ note, installed }: FirstStartFacts): VibestIs => {
  if (note === "") return "ready"

  if (note === MODS_OUTDATED) return "mismatched"

  if (note !== NOT_CONNECTED) return "waiting"

  return installed === null ? "looking" : installed ? "stopped" : "missing"
}

const pageFor = (vibest: VibestIs, { middle, projects, asked }: FirstStartFacts): FirstPage | null => {
  if (asked && vibest !== "ready") return vibest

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

  const underHub = facts.hub && !(facts.asked && vibest !== "ready")

  return { vibest, popup: popupFor(vibest, facts), page: underHub ? null : pageFor(vibest, facts) }
}

export const pageSaysNote = ({ vibest, page }: FirstStart): boolean => page === vibest && vibest !== "waiting"

export const noteLeadsToPage = ({ vibest, page }: FirstStart): boolean =>
  page !== vibest && vibest !== "ready" && vibest !== "waiting"
