import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { IssueUpdate, VibestProject, VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import type { HubAutomation } from "../../shared/hub-data.ts"
import { followedTop, type StartRequest } from "../../shared/project-page.ts"
import {
  attentionTarget,
  chosenAttention,
  durationText,
  groupByProject,
  issueUpdate,
  lastReplyId,
  nextRun,
  triggerLabel,
  triggerWithZone,
  oneLine,
  automationNow,
  automationSections,
  type Creator,
  creatorOf,
  fenced,
  runCounts,
  targetText,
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
    expect(triggerLabel({ type: "cron", cron: "0 9 * * 1" })).toBe("At 09:00, only on Monday")
    expect(triggerLabel({ type: "cron", cron: "0 9,18 * * *" })).toBe("At 09:00 and 18:00, every day")
    expect(triggerLabel({ type: "cron", cron: "*/5 * * * *" })).toBe("Every 5 minutes")
    expect(triggerLabel({ type: "cron", cron: "not cron" })).toBe("Cron not cron")
    expect(triggerLabel({ type: "at", at: "2026-10-27T09:00" })).toBe("Once, 2026-10-27 09:00")
    expect(triggerLabel({ type: "event", server: "github", event: "push" })).toBe("On github push")
  })

  it("shows a one-time instant without seconds, and a wall-clock time with its zone", () => {
    const once = (at: string) => triggerWithZone(automation({ trigger: { type: "at", at } }))

    expect(once("2026-12-13T16:39:55.050Z")).toMatch(/^Once, 2026-12-1[34] \d\d:\d\d$/)
    expect(once("2026-10-27T09:00")).toBe("Once, 2026-10-27 09:00 · UTC")
  })

  it("keeps one unit singular", () => {
    expect(durationText("1h")).toBe("1 hour")
  })
})

describe("nextRun", () => {
  it("counts down to an active automation's next run and shows none for a paused one", () => {
    expect(nextRun(automation({ nextDueAt: 10 * MINUTE }), 0)).toBe("in 10m")
    expect(nextRun(automation({ nextDueAt: 0 }), 0)).toBe("now")
    expect(nextRun(automation({ status: "paused", nextDueAt: 10 * MINUTE }), 0)).toBe("—")
  })

  it("counts down to the retry of a failed run, whose own time has passed", () => {
    expect(nextRun(automation({ nextDueAt: 0, retryAt: 6 * MINUTE }), MINUTE)).toBe("in 5m")
    expect(nextRun(automation({ nextDueAt: 0, retryAt: MINUTE }), MINUTE / 2)).toBe("in <1m")
    expect(nextRun(automation({ nextDueAt: 0, retryAt: MINUTE }), MINUTE)).toBe("now")
  })
})

it("groups open items under the project they belong to, keeping their order", () => {
  const groups = [group("web", "Web", "env_local", "prj_1"), group("api", "API", "env_mini", "prj_2")]
  const sections = groupByProject([ask("a", "prj_1"), ask("b", "prj_2", "env_mini"), ask("c", "prj_1")], groups)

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

describe("chosenAttention", () => {
  it("keeps the selected item when a newer one arrives", () => {
    expect(chosenAttention(["env:new", "env:a", "env:b"], "env:b")).toBe("env:b")
  })

  it("falls back to the first item once the selected one leaves the list", () => {
    expect(chosenAttention(["env:a", "env:c"], "env:b")).toBe("env:a")
  })

  it("picks the first item when nothing is selected", () => {
    expect(chosenAttention(["env:a", "env:b"], null)).toBe("env:a")
  })
})

describe("lastReplyId", () => {
  const reply = (sessionId: string, id: string) => ({
    environmentId: "env_local",
    sessionId,
    reply: { id, created: 0, reply: `Reply ${id}` },
  })

  const ref = { environmentId: "env_local", sessionId: "ses_1" }

  it("changes when the same session replies again", () => {
    const before = [reply("ses_1", "r1"), reply("ses_2", "r2")]

    expect(lastReplyId(before, ref)).toBe("r1")
    expect(lastReplyId([...before, reply("ses_1", "r3")], ref)).toBe("r3")
  })

  it("is null before the session replied", () => {
    expect(lastReplyId([reply("ses_2", "r2")], ref)).toBeNull()
  })
})

describe("issueUpdate", () => {
  const update = (issueId: string, status: "todo" | "in_progress", environmentId = "env_local"): IssueUpdate => ({
    issueId,
    projectId: "prj_1",
    number: 7,
    title: "Fix it",
    status,
    sessions: [],
    artifacts: [],
    createdAt: 0,
    updatedAt: 0,
    environmentId,
  })

  it("returns the feed's copy of the item's issue", () => {
    const item = { ...ask("att_1", "prj_1"), issueId: "iss_1" }

    expect(issueUpdate([update("iss_2", "todo"), update("iss_1", "in_progress")], item)?.status).toBe("in_progress")
  })

  it("ignores the same issue id on another environment", () => {
    const item = { ...ask("att_1", "prj_1"), issueId: "iss_1" }

    expect(issueUpdate([update("iss_1", "in_progress", "env_other")], item)).toBeNull()
  })
})

describe("automation detail text", () => {
  it("lists what runs first, and puts a one-time automation whose time passed with the finished ones", () => {
    const at = { type: "at", at: "2026-12-13T16:39:55.050Z" } as const

    const list = [
      automation({ automationId: "aut_done", status: "done", lastRunAt: 1 }),
      automation({ automationId: "aut_missed", status: "paused", trigger: at, nextDueAt: MINUTE, updatedAt: 2 }),
      automation({ automationId: "aut_upcoming", status: "paused", trigger: at, nextDueAt: 9 * MINUTE, updatedAt: 1 }),
      automation({ automationId: "aut_paused", status: "paused", updatedAt: 3 }),
      automation({ automationId: "aut_later", nextDueAt: 9 * MINUTE }),
      automation({ automationId: "aut_soon", nextDueAt: 6 * MINUTE }),
    ]

    expect(automationSections(list, 5 * MINUTE).map((s) => [s.title, s.items.map((a) => a.automationId)])).toEqual([
      ["Active", ["aut_soon", "aut_later"]],
      ["Paused", ["aut_paused", "aut_upcoming"]],
      ["Finished", ["aut_missed", "aut_done"]],
    ])
  })

  it("leaves out a section with nothing in it", () => {
    expect(automationSections([automation({})], 0).map((s) => s.title)).toEqual(["Active"])
  })

  it("says when an active one runs next, when another last ran, and that a run failed", () => {
    expect(automationNow(automation({ nextDueAt: 10 * MINUTE }), 0)).toBe("Next run in 10m")
    expect(automationNow(automation({ nextDueAt: 10 * MINUTE, lastOutcome: "failed" }), 0)).toBe("Last run failed")
    expect(automationNow(automation({ status: "paused" }), 0)).toBe("Never ran")
    expect(automationNow(automation({ status: "paused", lastOutcome: "failed" }), 0)).toBe("Last run failed")
    expect(automationNow(automation({ status: "done", lastRunAt: 0, lastOutcome: "failed" }), 3 * MINUTE)).toBe(
      "Ran 3m ago",
    )
  })

  it("counts successful runs, and failures in a row while there are any", () => {
    expect(runCounts(automation({ failures: 1 }))).toBe("0 successful runs · 1 failure in a row")
    expect(runCounts(automation({ runCount: 1 }))).toBe("1 successful run")
  })

  const creator: Creator = { name: "Triage bugs", opens: null }
  const code = { type: "code", codeFile: "triage.ts", code: "x" } as const

  it("names where each run of a prompt goes, its creator when it has no target", () => {
    expect(targetText(automation({ target: { type: "run", agent: "reviewer" } }), creator)).toBe(
      "Starts a new reviewer session each time",
    )
    expect(targetText(automation({}), creator)).toBe("Sends to Triage bugs, the session that created it")
    expect(targetText(automation({}), null)).toBeNull()
  })

  it("says that code sends only when it returns send, and may name another target", () => {
    expect(targetText(automation({ action: code }), creator)).toBe(
      "Only when the code returns send: sends to Triage bugs, the session that created it. The code may name another target.",
    )
    expect(targetText(automation({ action: code }), null)).toBe(
      "Only when the code returns send, to the target the code names",
    )
  })

  it("opens the creator only while it has a terminal, and still names it after", () => {
    const made = automation({ actor: { type: "session", environmentId: "env_local", sessionId: "ses_1" } })

    const session = (address: string | null): VibestSession => ({
      session: {
        sessionId: "ses_1",
        environmentId: "env_local",
        projectId: "prj_1",
        title: "Triage bugs",
      } as VibestSession["session"],
      local: true,
      parent: null,
      address,
      status: "idle",
      branch: "",
    })

    const web = (address: string | null): ProjectGroup => ({
      ...group("web", "Web", "env_local", "prj_1"),
      sessions: [session(address)],
    })

    expect(creatorOf(made, web("term_1"))?.opens?.session?.address).toBe("term_1")
    expect(creatorOf(made, web(null))).toEqual({ name: "Triage bugs", opens: null })
    expect(creatorOf(made, group("web", "Web", "env_local", "prj_1"))).toEqual({ name: "ses_1", opens: null })
    expect(creatorOf(automation({}), web("term_1"))).toBeNull()
  })

  it("fences code with a fence longer than any backticks inside it", () => {
    expect(fenced("a ``` b", "js")).toBe("````js\na ``` b\n````")
    expect(fenced("plain")).toBe("```\nplain\n```")
  })
})
