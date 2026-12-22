import { type ProjectGroup, projectGroups as groupsOf } from "@vibest/state/project-groups"
import { runningInHc, sessionKey, type VibestState } from "@vibest/state/vibest-model"

export const leadingInHc = (state: VibestState): VibestState => {
  const holding = new Set(state.sessions.filter(runningInHc).map((s) => sessionKey(s.session)))

  return {
    ...state,
    sessions: state.sessions.map((s) =>
      s.parent === null || holding.has(sessionKey({ environmentId: s.session.environmentId, sessionId: s.parent }))
        ? s
        : { ...s, parent: null },
    ),
  }
}

export const projectGroups = (state: VibestState): ProjectGroup[] =>
  groupsOf(state).map((group) => ({ ...group, tops: group.tops.filter(runningInHc) }))
