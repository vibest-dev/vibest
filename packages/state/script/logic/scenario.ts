import { type ProjectGroup, projectGroups } from "../../src/project-groups.ts"
import type { SessionRef, WatchedState } from "../../src/vibest-model.ts"
import { fixtures, id, LOCAL, run } from "../scenarios.ts"

export type Scenario = keyof ReturnType<typeof fixtures>

export const watched = (scenario: Scenario): WatchedState => run(fixtures()[scenario])

export const groupsOf = (scenario: Scenario): ProjectGroup[] => projectGroups(watched(scenario))

export const groupOf = (scenario: Scenario, key: string): ProjectGroup =>
  groupsOf(scenario).find((group) => group.key === key)!

export const sessionRef = (n: number, environmentId = LOCAL): SessionRef => ({
  environmentId,
  sessionId: id("ses", n),
})
