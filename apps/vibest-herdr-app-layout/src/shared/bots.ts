import type { WatchedState } from "@vibest/state/vibest-model"

import type { HubData } from "./hub-data.ts"

const key = (environmentId: string, projectId: string): string => `${environmentId}:${projectId}`

const BOT_FOLDER = /\/\.vibest\/bots\/[^/]+$/

export const withoutBots = (state: WatchedState, hub: HubData) => {
  const bots = new Set([
    ...state.projects
      .filter(({ project }) => BOT_FOLDER.test(project.directory))
      .map(({ environmentId, project }) => key(environmentId, project.projectId)),
    ...state.sessions
      .filter(({ session }) => session.runtime === "none")
      .map(({ session }) => key(session.environmentId, session.projectId)),
  ])

  const stays = (item: { readonly environmentId: string; readonly projectId: string }) =>
    !bots.has(key(item.environmentId, item.projectId))

  return {
    state: {
      ...state,
      projects: state.projects.filter(({ environmentId, project }) => stays({ environmentId, ...project })),
      sessions: state.sessions.filter(({ session }) => stays(session)),
    },
    hub: { ...hub, attention: hub.attention.filter(stays), automations: hub.automations.filter(stays) },
  }
}
