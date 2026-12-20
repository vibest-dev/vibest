import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestProject, VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import type { HubAutomation } from "../../shared/hub-data.ts"
import { followedTop, type StartRequest } from "../../shared/project-page.ts"
import {
  actionText,
  attentionTarget,
  durationText,
  groupAttention,
  nextRun,
  triggerLabel,
  oneLine,
} from "./hub-format.ts"

const MINUTE = 60_000

const automation = (over: Partial<HubAutomation>): HubAutomation => ({
  automationId: "aut_1",
  name: "Nightly triage",
  projectId: "prj_1",
  actor: { type: "user" },
  trigger: { type: "every", every: "5m" },
  timeZone: "UTC",
  action: { type: "prompt", prompt: "Triage new issues" },
  status: "active",
  runCount: 0,
  failures: 0,
  createdAt: 0,
  updatedAt: 0,
  environmentId: "env_local",
  ...over,
})

const ask = (attentionId: string, projectId: string, environmentId = "env_local"): VibestAttention => ({
  attentionId,
  projectId,
  sessionId: null,
  issueId: null,
  summary: `Review ${attentionId}`,
  ui: null,
  createdAt: 0,
  updatedAt: 0,
  resolvedAt: null,
  environmentId,
})

const group = (key: string, label: string, environmentId: string, projectId: string): ProjectGroup => ({
  key,
  label,
  members: [
    {
      environmentId,
      label: null,
      machine: null,
      project: { project: { projectId } as VibestProject["project"], environmentId, changedAt: 0 },
    },
  ],
  tops: [],
  sessions: [],
})

describe("attentionTarget", () => {
  const top = (sessionId: string, environmentId: string, projectId: string, local: boolean): VibestSession => ({
    session: { sessionId, environmentId, projectId, parentSessionId: null } as VibestSession["session"],
    local,
    parent: null,
    address: `${environmentId}/${sessionId}`,
    status: "idle",
    branch: "",
  })

  const localTop = top("ses_local", "env_local", "prj_app", true)
  const miniTop = top("ses_mini", "env_mini", "prj_mini_app", false)
  const local = group("h/app", "app", "env_local", "prj_app")
  const mini = group("h/app", "app", "env_mini", "prj_mini_app")

  const app: ProjectGroup = {
    ...local,
    members: [...local.members, ...mini.members],
    tops: [localTop, miniTop],
    sessions: [localTop, miniTop],
  }

  it("opens the conversation on the item's own machine when it names no session", () => {
    expect(attentionTarget(app, ask("att_1", "prj_mini_app", "env_mini"))).toEqual({
      session: miniTop,
      environmentId: "env_mini",
      fresh: true,
    })
  })

  it("opens the named session, and the start page on its machine when that session is gone", () => {
    expect(attentionTarget(app, { ...ask("att_2", "prj_app"), sessionId: "ses_local" }).session).toBe(localTop)
    expect(attentionTarget(app, { ...ask("att_3", "prj_mini_app", "env_mini"), sessionId: "ses_gone" })).toEqual({
      session: null,
      environmentId: "env_mini",
      fresh: true,
    })
  })

  it("keeps the remote start page through the sidebar's follow step when only this machine has a conversation", () => {
    const localOnly: ProjectGroup = { ...app, tops: [localTop], sessions: [localTop] }
    const target = attentionTarget(localOnly, ask("att_4", "prj_mini_app", "env_mini"))

    const start = (fresh: boolean): StartRequest => ({
      key: localOnly.key,
      label: localOnly.label,
      fresh,
      places: [],
      environmentId: target.environmentId,
      launched: null,
      originTab: null,
    })

    expect(target.session).toBeNull()
    expect(followedTop(localOnly, start(target.fresh))).toBeNull()
    expect(followedTop(localOnly, start(false))).toBe(localTop)
  })
})

describe("triggerLabel", () => {
  it("names each trigger the way a person says it", () => {
    expect(triggerLabel({ type: "every", every: "5m" })).toBe("Every 5 minutes")
    expect(triggerLabel({ type: "every", every: "2 hours" })).toBe("Every 2 hours")
    expect(triggerLabel({ type: "cron", cron: "0 9 * * 1" })).toBe("Cron 0 9 * * 1")
    expect(triggerLabel({ type: "at", at: "2026-10-27T09:00" })).toBe("At 2026-10-27 09:00")
    expect(triggerLabel({ type: "event", server: "github", event: "push" })).toBe("On github push")
  })

  it("keeps one unit singular", () => {
    expect(durationText("1h")).toBe("1 hour")
  })
})

describe("nextRun", () => {
  it("counts down to an active automation's next run and shows none for a paused one", () => {
    expect(nextRun(automation({ nextDueAt: 10 * MINUTE }), 0)).toBe("in 10m")
    expect(nextRun(automation({ nextDueAt: 0 }), 0)).toBe("Now")
    expect(nextRun(automation({ status: "paused", nextDueAt: 10 * MINUTE }), 0)).toBe("—")
  })
})

it("describes a code automation by its file", () => {
  expect(actionText(automation({ action: { type: "code", codeFile: "triage.ts", code: "x" } }))).toBe("triage.ts")
})

it("groups open items under the project they belong to, keeping their order", () => {
  const groups = [group("web", "Web", "env_local", "prj_1"), group("api", "API", "env_mini", "prj_2")]
  const sections = groupAttention([ask("a", "prj_1"), ask("b", "prj_2", "env_mini"), ask("c", "prj_1")], groups)

  expect(sections.map((s) => [s.group?.label, s.items.map((i) => i.attentionId)])).toEqual([
    ["Web", ["a", "c"]],
    ["API", ["b"]],
  ])
})

it("oneLine folds a multi-line summary into one line", () => {
  expect(oneLine('Neither can take this.\n\nAutomation "PR review"  failed\n')).toBe(
    'Neither can take this. Automation "PR review" failed',
  )
})
