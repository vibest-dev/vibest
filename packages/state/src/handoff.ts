import type { Subscription } from "@vibest/schema/subscription"

import { harnessProblem } from "./harness-list.ts"
import { shownStatus, type VibestHarness, type VibestSession } from "./vibest-model.ts"

export interface Destination {
  readonly harness: string
  readonly providers: readonly string[]
}

export type Offer = { readonly to: Destination; readonly why: "" } | { readonly to: null; readonly why: string }

const refused = (why: string): Offer => ({ to: null, why })

const reached = (usage: typeof Subscription.Encoded, now: number): boolean =>
  usage.limits.some(
    (limit) =>
      limit.status === "limited" &&
      limit.window !== "monthly-auto" &&
      limit.window !== "monthly-api" &&
      !(limit.resetAt !== null && limit.resetAt <= now),
  )

export const destination = (
  harness: VibestHarness,
  usage: readonly (typeof Subscription.Encoded)[],
  now: number,
): Offer => {
  const problem = harnessProblem(harness.availability)

  if (problem !== "") return refused(problem)

  const providers: string[] = []
  let why = ""

  for (const row of usage.filter((each) => each.harness === harness.id)) {
    if (row.error !== undefined) why = "Couldn't check account"
    else if (row.account.type === "none") why ||= "Not signed in"
    else if (reached(row, now)) why = "Usage limit reached"
    else providers.push(row.provider)
  }

  if (providers.length === 0 && why !== "") return refused(why)

  return { to: { harness: harness.id, providers }, why: "" }
}

export const handoffChoice = (to: Destination, model?: { readonly modelId: string; readonly provider?: string }) => {
  const provider = model?.provider
  const known = to.providers.length === 0 || to.providers.some((id) => id === "" || id === provider)

  if (!known) return null

  return {
    harness: to.harness,
    ...(provider !== undefined && { provider }),
    ...(model !== undefined && { model: model.modelId }),
  }
}

export const movesProgram = ({ session }: VibestSession): boolean =>
  session.parentSessionId === null && session.remoteParent === undefined

const interruptsTurn = (session: VibestSession): boolean => {
  const { execution } = session.session

  if (execution) return execution.outcome === undefined

  const status = shownStatus(session)

  return status === "working" || status === "blocked"
}

export const handoffWords = (session: VibestSession, name: string): string => {
  const cut = interruptsTurn(session) ? " This will cut off the current turn." : ""

  const stopped = movesProgram(session)
    ? ` The program that runs now is stopped first. If ${name} does not start, the session stays, but the old program does not come back.`
    : ""

  return `${name} will continue in the same folder with this session’s messages.${cut}${stopped}`
}
