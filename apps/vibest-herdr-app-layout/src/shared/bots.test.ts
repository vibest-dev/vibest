import { LOCAL, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it } from "vitest"

import { withoutBots } from "./bots.ts"
import { NO_HUB } from "./hub-data.ts"

const automation = (projectId: string) => ({
  automationId: `aut_${projectId}`,
  name: "Every morning",
  environmentId: LOCAL,
  projectId,
  actor: { type: "user" as const },
  trigger: { type: "every" as const, every: "1 day" },
  timeZone: "UTC",
  action: { type: "prompt" as const, prompt: "Write" },
  status: "active" as const,
  runCount: 0,
  failures: 0,
  createdAt: 1,
  updatedAt: 1,
})

it("leaves out the bots, their folders and what they do by themselves", () => {
  const state = {
    ...emptyState(""),
    projects: [
      projectOf({ projectId: "shop", directory: "/home/me/shop" }),
      projectOf({ projectId: "juno", directory: "/home/me/.vibest/bots/juno" }),
      projectOf({ projectId: "nora", directory: "/srv/vibest/bots/nora" }),
    ],
    sessions: [
      sessionOf({ sessionId: "ses_shop", projectId: "shop" }),
      sessionOf({ sessionId: "ses_nora", projectId: "nora", runtime: "none" }),
    ],
  }

  const shown = withoutBots(state, { ...NO_HUB, automations: ["shop", "juno", "nora"].map(automation) })

  expect(shown.state.projects.map(({ project }) => project.projectId)).toEqual(["shop"])
  expect(shown.state.sessions.map(({ session }) => session.sessionId)).toEqual(["ses_shop"])
  expect(shown.hub.automations.map(({ projectId }) => projectId)).toEqual(["shop"])
})
