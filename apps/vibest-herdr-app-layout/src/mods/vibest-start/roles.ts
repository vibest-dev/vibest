import type { VibestHarness } from "@vibest/state/vibest-model"

import type { Success } from "../../shared/vibest-api.ts"

export type Role = Success<"agent.list">["data"][number]

export const chosenRole = <R extends Pick<Role, "agentId">>(roles: readonly R[], picked: string | null): R | null =>
  roles.find((role) => role.agentId === picked) ?? roles[0] ?? null

export const isSoleRole = <R extends Pick<Role, "agentId">>(roles: readonly R[], chosen: R | null): boolean =>
  chosen !== null && roles.length === 1 && roles[0]!.agentId === chosen.agentId

export const isSoleHarness = (
  harnesses: readonly Pick<VibestHarness, "id" | "availability">[],
  chosen: Pick<VibestHarness, "id"> | null,
): boolean => {
  if (chosen === null) return false

  const listed = harnesses.filter((h) => h.availability !== "missing")

  return listed.length === 1 && listed[0]!.id === chosen.id
}
