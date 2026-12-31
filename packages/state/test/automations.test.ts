import { describe, expect, it } from "vitest"

import {
  ANOTHER_AGENT,
  ARCHIVED_AGENT,
  ARCHIVED_OUTPUT,
  automationActions,
  automationNow,
  automationSections,
  automationSessionRefs,
  automationStatusText,
  type Creator,
  creatorOf,
  durationText,
  fenced,
  type HubAutomation,
  lastRunText,
  nextRun,
  outputOf,
  resolveAutomationSessions,
  type ResolvedSession,
  resolveSession,
  runCounts,
  sessionToOpen,
  STATUS_TEXT,
  targetText,
  triggerLabel,
  triggerWithZone,
} from "../src/automations.ts"
import type { ProjectGroup } from "../src/project-groups.ts"
import type { VibestProject, VibestSession } from "../src/vibest-model.ts"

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

const group = (key: string, label: string, environmentId: string, projectId: string): ProjectGroup => ({
  key,
  label,
  name: label,
  machine: null,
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
    expect(nextRun(automation({ nextDueAt: 179 * MINUTE }), 0)).toBe("in 2h 59m")
    expect(nextRun(automation({ nextDueAt: 0 }), 0)).toBe("now")
    expect(nextRun(automation({ status: "paused", nextDueAt: 10 * MINUTE }), 0)).toBe("—")
  })

  it("counts down to the retry of a failed run, whose own time has passed", () => {
    expect(nextRun(automation({ nextDueAt: 0, retryAt: 6 * MINUTE }), MINUTE)).toBe("in 5m")
    expect(nextRun(automation({ nextDueAt: 0, retryAt: MINUTE }), MINUTE / 2)).toBe("in <1m")
    expect(nextRun(automation({ nextDueAt: 0, retryAt: MINUTE }), MINUTE)).toBe("now")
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
    expect(STATUS_TEXT.get("done")).toBe("Finished")
  })

  it("says when an active one runs next, when another last ran, and that a run failed", () => {
    expect(automationNow(automation({ nextDueAt: 10 * MINUTE }), 0)).toBe("Next run in 10m")
    expect(automationNow(automation({ nextDueAt: 10 * MINUTE }), 0, true)).toBe("Never ran")
    expect(automationNow(automation({ nextDueAt: 10 * MINUTE, lastRunAt: 0 }), 3 * MINUTE, true)).toBe("Ran 3m ago")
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

  it("uses Finished for done status and plain words for last run outcomes", () => {
    expect(STATUS_TEXT.get("done")).toBe("Finished")
    expect(lastRunText(automation({}), 1000)).toBe("Hasn't run yet")
    expect(lastRunText(automation({ lastRunAt: 1000, lastOutcome: "fired" }), 1000)).toBe("Ran now")
    expect(lastRunText(automation({ lastRunAt: 0, lastOutcome: "late" }), 3 * MINUTE)).toBe("Ran 3m ago · late")
    expect(lastRunText(automation({ lastRunAt: 1000, lastOutcome: "failed" }), 1000)).toBe("now · failed")
    expect(lastRunText(automation({ lastRunAt: 1000, lastOutcome: "skipped" }), 1000)).toBe("now · skipped")
  })

  const creator: Creator = { name: "Triage bugs", opens: null }
  const code = { type: "code", codeFile: "triage.ts", code: "x" } as const

  it("names where each run of a prompt goes, its creator when it has no target", () => {
    expect(targetText(automation({ target: { type: "run", agent: "reviewer" } }), null, creator)).toBe(
      "Starts a new reviewer session each time",
    )
    expect(targetText(automation({ target: { type: "run", agent: "reviewer", session: "same" } }), null, creator)).toBe(
      "Keeps one reviewer session",
    )
    expect(targetText(automation({}), null, creator)).toBe("Sends to Triage bugs, the session that created it")
    expect(targetText(automation({}), null, null)).toBeNull()
  })

  it("names the session a reminder goes to, and hides the receipt that only repeats its id", () => {
    const reminder = automation({
      target: { type: "send", sessionId: "ses_1" },
      lastOutput: "Sent prompt to ses_1",
    })

    expect(automationSessionRefs(reminder)).toEqual({
      creator: null,
      recipient: { environmentId: "env_local", sessionId: "ses_1" },
    })
    expect(targetText(reminder, { id: "ses_1", name: "Triage bugs", archived: false }, null)).toBe(
      "Sends to Triage bugs",
    )
    expect(targetText(reminder, { id: null, name: "Triage bugs", archived: true }, null)).toBe("Sends to Triage bugs")
    expect(targetText(reminder, null, null)).toBe(`Sends to ${ANOTHER_AGENT}`)
    expect(targetText(reminder, { id: null, name: null, archived: true }, null)).toBe(`Sends to ${ARCHIVED_AGENT}`)

    const actor = { type: "session", environmentId: "env_local", sessionId: "ses_1" } as const
    const archived = "ses_000000000062FixtureFixture was archived; run a new session"

    const outputs: ReadonlyArray<readonly [Partial<HubAutomation>, string | null]> = [
      [reminder, null],
      [{ ...reminder, lastOutput: "No new issues" }, "No new issues"],
      [{ ...reminder, lastOutput: archived }, ARCHIVED_OUTPUT],
      [{ ...reminder, action: code, lastOutput: `Paused: ${archived}` }, ARCHIVED_OUTPUT],
      [{ ...reminder, action: code, lastOutput: `Paused: ${archived}\nmy output` }, `${ARCHIVED_OUTPUT}\nmy output`],
      [{ actor, lastOutput: "Sent prompt to ses_1" }, null],
      [{ actor, action: code, lastOutput: "Sent prompt to ses_1" }, "Sent"],
      [{ actor, action: code, lastOutput: "Sent prompt to ses_1\nmy output" }, "my output"],
      [{ actor, action: code, lastOutput: "Ran agent session ses_1" }, "Started an agent"],
      [{ actor, action: code, lastOutput: "Ran agent session ses_1\nmy output" }, "my output"],
    ]

    for (const [over, expected] of outputs) expect(outputOf(automation(over))).toBe(expected)
  })

  it("says that code sends only when it returns send, and may name another target", () => {
    expect(targetText(automation({ action: code }), null, creator)).toBe(
      "Only when the code returns send: sends to Triage bugs, the session that created it. The code may name another target.",
    )
    expect(targetText(automation({ action: code }), null, null)).toBe(
      "Only when the code returns send, to the target the code names",
    )
  })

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

  it("opens the creator only while it has a terminal, and still names it after", () => {
    const made = automation({ actor: { type: "session", environmentId: "env_local", sessionId: "ses_1" } })
    const empty = group("web", "Web", "env_local", "prj_1")

    expect(creatorOf(made, web("term_1"))?.opens?.session?.address).toBe("term_1")
    expect(creatorOf(automation({}), web("term_1"))).toBeNull()

    const cases: ReadonlyArray<readonly [ProjectGroup, ResolvedSession | undefined, string]> = [
      [web(null), undefined, "Triage bugs"],
      [empty, undefined, ANOTHER_AGENT],
      [empty, { id: null, name: null, archived: true }, ARCHIVED_AGENT],
      [empty, { id: null, name: "Display Desk", archived: true }, "Display Desk"],
      [web(null), { id: null, name: "Ended", archived: false }, "Ended"],
    ]

    for (const [place, resolved, name] of cases) expect(creatorOf(made, place, resolved)).toEqual({ name, opens: null })
  })

  it("opens the send target when set, falling back to the creator only when no other session receives it", () => {
    const liveSession = (sessionId: string, address: string | null): VibestSession => ({
      session: {
        sessionId,
        environmentId: "env_local",
        projectId: "prj_1",
        title: sessionId,
      } as VibestSession["session"],
      local: true,
      parent: null,
      address,
      status: "idle",
      branch: "",
    })

    const web: ProjectGroup = {
      ...group("web", "Web", "env_local", "prj_1"),
      sessions: [
        liveSession("ses_creator", "term_creator"),
        liveSession("ses_target", "term_target"),
        liveSession("ses_ended", null),
      ],
    }

    const summaries = web.sessions.map(({ session }) => session)

    const openId = (over: Partial<HubAutomation>, place: ProjectGroup | null = web) => {
      const item = automation(over)
      const { target } = resolveAutomationSessions(item, (ref) => resolveSession(summaries, ref, true))

      return sessionToOpen(item, place, target)?.session?.session.sessionId ?? null
    }

    const bySession = { type: "session", environmentId: "env_local", sessionId: "ses_creator" } as const
    const byUser = { type: "user" } as const
    const toTarget = { type: "send", sessionId: "ses_target" } as const
    const toEnded = { type: "send", sessionId: "ses_ended" } as const
    const toRun = { type: "run", agent: "general" } as const
    const toSame = { type: "run", agent: "general", session: "same" } as const

    expect(openId({ actor: bySession, target: toTarget })).toBe("ses_target")
    expect(openId({ actor: byUser, target: toTarget })).toBe("ses_target")
    expect(openId({ actor: bySession, target: toEnded })).toBeNull()
    expect(openId({ actor: bySession })).toBe("ses_creator")
    expect(openId({ actor: byUser, target: toRun })).toBeNull()
    expect(openId({ actor: bySession, target: toRun })).toBe("ses_creator")
    expect(openId({ actor: bySession, target: toSame, agentSessionId: "ses_target" })).toBe("ses_target")
    expect(openId({ actor: bySession, target: toTarget }, null)).toBeNull()
  })

  it("resolves unique prefixes on the same computer and keeps ambiguous or incomplete lookups unarchived", () => {
    const sessions = [
      { environmentId: "env_local", sessionId: "ses_abc111", title: "Kiln", state: "running" },
      { environmentId: "env_local", sessionId: "ses_abc222", title: "Glaze", state: "stopped" },
      { environmentId: "env_other", sessionId: "ses_abc111", title: "Other", state: "running" },
    ]

    expect(resolveSession(sessions, { environmentId: "env_local", sessionId: "ses_abc1" }, true)).toEqual({
      id: "ses_abc111",
      name: "Kiln",
      archived: false,
    })
    expect(resolveSession(sessions, { environmentId: "env_local", sessionId: "ses_abc" }, true)).toEqual({
      id: null,
      name: null,
      archived: false,
    })
    expect(resolveSession(sessions, { environmentId: "env_local", sessionId: "ses_zzz" }, false)).toEqual({
      id: null,
      name: null,
      archived: false,
    })
    expect(resolveSession(sessions, { environmentId: "env_local", sessionId: "ses_zzz" }, true)).toEqual({
      id: null,
      name: null,
      archived: true,
    })
  })

  it("hides Pause, Run now and Resume on finished, expired paused one-time, and archived-target automations", () => {
    const at = { type: "at", at: "2026-12-13T16:39:55.050Z" } as const

    const shown = (over: Partial<HubAutomation>, targetArchived: boolean) =>
      Object.entries(automationActions(automation(over), 10 * MINUTE, targetArchived))
        .filter(([, on]) => on)
        .map(([name]) => name)

    const cases: ReadonlyArray<readonly [Partial<HubAutomation>, boolean, readonly string[]]> = [
      [{ status: "active" }, false, ["pause", "runNow", "remove"]],
      [{ status: "active" }, true, ["remove"]],
      [{ status: "paused" }, false, ["resume", "runNow", "remove"]],
      [{ status: "paused" }, true, ["remove"]],
      [{ status: "paused", trigger: at, nextDueAt: MINUTE }, false, ["remove"]],
      [{ status: "done" }, false, ["remove"]],
    ]

    for (const [over, archived, names] of cases) expect(shown(over, archived)).toEqual(names)
  })

  it("groups archived-target automations and labels their status as Target archived", () => {
    const active = automation({ automationId: "a", status: "active" })
    const archived = automation({ automationId: "b", status: "active" })
    const done = automation({ automationId: "c", status: "done" })

    expect(
      automationSections([active, archived, done], 0, (item) => item.automationId === "b").map((section) => [
        section.title,
        section.items.map((item) => item.automationId),
      ]),
    ).toEqual([
      ["Active", ["a"]],
      ["Target archived", ["b"]],
      ["Finished", ["c"]],
    ])
    expect(automationStatusText(active, 0, false)).toBe("Active")
    expect(automationStatusText(archived, 0, true)).toBe("Target archived")
    expect(automationStatusText(done, 0, true)).toBe("Finished")
  })

  it("fences code with a fence longer than any backticks inside it", () => {
    expect(fenced("a ``` b", "js")).toBe("````js\na ``` b\n````")
    expect(fenced("plain")).toBe("```\nplain\n```")
  })
})
