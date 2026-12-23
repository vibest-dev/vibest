import { type ProjectGroup, projectGroups } from "../../src/project-groups.ts"
import { type SessionRef, sameSession, type VibestSession, type WatchedState } from "../../src/vibest-model.ts"
import { placed } from "../../src/watch-state.ts"
import { fixtures, id, LOCAL, run } from "../scenarios.ts"

export type Scenario = keyof ReturnType<typeof fixtures>

export const watched = (scenario: Scenario): WatchedState => {
  const state = run(fixtures()[scenario])

  const terminals = state.sessions.flatMap(({ session: { sessionId, terminal } }) =>
    terminal?.runtime === "hc" ? [[sessionId, terminal.target.address!] as const] : [],
  )

  return placed(state, new Map(terminals))
}

export const groupsOf = (scenario: Scenario): ProjectGroup[] => projectGroups(watched(scenario))

export const groupOf = (scenario: Scenario, key: string): ProjectGroup =>
  groupsOf(scenario).find((group) => group.key === key)!

export const sessionIn = (scenario: Scenario, ref: SessionRef): VibestSession =>
  watched(scenario).sessions.find((s) => sameSession(s.session, ref))!

export const sessionRef = (n: number, environmentId = LOCAL): SessionRef => ({
  environmentId,
  sessionId: id("ses", n),
})
