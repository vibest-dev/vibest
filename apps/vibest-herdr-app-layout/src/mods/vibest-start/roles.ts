import type { Success } from "../../shared/vibest-api.ts"

export type Role = Success<"agent.list">["data"][number]

export const chosenRole = <R extends Pick<Role, "agentId">>(roles: readonly R[], picked: string | null): R | null =>
  roles.find((role) => role.agentId === picked) ?? roles[0] ?? null
