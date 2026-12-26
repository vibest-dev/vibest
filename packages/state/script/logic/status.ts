import type { AgentStatus, Execution, Needs } from "@vibest/schema/session"

import { type SessionRef, shownStatus } from "../../src/vibest-model.ts"
import { answers } from "./case.ts"
import { type Scenario, sessionIn, sessionRef } from "./scenario.ts"

const shown = answers(
  "shownStatus",
  (i: {
    scenario: Scenario
    session: SessionRef
    status: AgentStatus
    needs?: Needs | null
    outcome?: Execution["outcome"]
  }) => {
    const found = sessionIn(i.scenario, i.session)

    const session = {
      ...found.session,
      ...(i.needs !== undefined && { needs: i.needs }),
      ...(i.outcome !== undefined && { execution: { executionId: 1, outcome: i.outcome, summary: "", endedAt: 1 } }),
    }

    return shownStatus({ ...found, session, status: i.status })
  },
)

const SESSION = { scenario: "machines", session: sessionRef(1) } as const

export const status = () => [
  shown("a session that finished is done until somebody has looked", { ...SESSION, status: "idle", needs: "look" }),
  shown("failed and not looked at reads Error", { ...SESSION, status: "idle", needs: "look", outcome: "failed" }),
  shown("one that was looked at is idle, whatever its terminal still says", {
    ...SESSION,
    status: "done",
    needs: null,
  }),
  shown("one with an open attention item that works is working", { ...SESSION, status: "working", needs: "answer" }),
  shown("one with an open attention item at rest is idle", { ...SESSION, status: "idle", needs: "answer" }),
  shown("one with an open attention item that is through is idle", { ...SESSION, status: "done", needs: "answer" }),
  shown("one blocked in its terminal needs the person", { ...SESSION, status: "blocked", needs: "answer" }),
  shown("one with an open attention item that failed reads Error", {
    ...SESSION,
    status: "idle",
    needs: "answer",
    outcome: "failed",
  }),
  shown("one that works again is working", { ...SESSION, status: "working", needs: "look" }),
  shown("the terminal says it for a vibestd that does not", { ...SESSION, status: "done" }),
]
