import {
  ago,
  automationActions,
  automationNow,
  automationSections,
  type Creator,
  creatorOf,
  fenced,
  type HubAutomation,
  nextRun,
  outputOf,
  type ResolvedSession,
  runCounts,
  targetText,
  triggerLabel,
  triggerWithZone,
} from "../../src/automations.ts"
import { sessionKey } from "../../src/vibest-model.ts"
import { id, LOCAL } from "../scenarios.ts"
import { answers } from "./case.ts"
import { groupOf, type Scenario, sessionRef } from "./scenario.ts"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = 100 * MINUTE

const automation = (over: Partial<HubAutomation> = {}): HubAutomation => ({
  automationId: id("aut", 1),
  name: "Nightly triage",
  projectId: id("prj", 1),
  actor: { type: "user" },
  trigger: { type: "every", every: "5m" },
  timeZone: "Asia/Shanghai",
  action: { type: "prompt", prompt: "Triage new issues" },
  status: "active",
  runCount: 0,
  failures: 0,
  createdAt: 0,
  updatedAt: 0,
  environmentId: LOCAL,
  ...over,
})

const trigger = answers("triggerLabel", (i: { trigger: HubAutomation["trigger"] }) => triggerLabel(i.trigger))
const cron = (rule: string, expression: string) => trigger(rule, { trigger: { type: "cron", cron: expression } })
const zoned = answers("triggerWithZone", (i: { automation: HubAutomation }) => triggerWithZone(i.automation))

const sections = answers("automationSections", (i: { automations: readonly HubAutomation[]; now: number }) =>
  automationSections(i.automations, i.now).map(({ title, shown, items }) => ({
    title,
    shown,
    items: items.map((item) => item.name),
  })),
)

const state = answers("automationNow", (i: { automation: HubAutomation; now: number }) =>
  automationNow(i.automation, i.now),
)

const next = answers("nextRun", (i: { automation: HubAutomation; now: number }) => nextRun(i.automation, i.now))
const past = answers("ago", (i: { at: number; now: number }) => ago(i.at, i.now))
const counts = answers("runCounts", (i: { automation: HubAutomation }) => runCounts(i.automation))

const madeBy = answers(
  "creatorOf",
  (i: { automation: HubAutomation; scenario: Scenario; project: string; resolved?: ResolvedSession }) => {
    const creator = creatorOf(i.automation, groupOf(i.scenario, i.project), i.resolved)

    return (
      creator && {
        name: creator.name,
        opens: creator.opens?.session ? sessionKey(creator.opens.session.session) : null,
      }
    )
  },
)

const target = answers(
  "targetText",
  (i: { automation: HubAutomation; recipient?: ResolvedSession | null; creator: Creator | null }) =>
    targetText(i.automation, i.recipient ?? null, i.creator),
)

const output = answers("outputOf", (i: { automation: HubAutomation }) => outputOf(i.automation))

const buttons = answers("automationActions", (i: { automation: HubAutomation; now: number; targetArchived: boolean }) =>
  automationActions(i.automation, i.now, i.targetArchived),
)

const block = answers("fenced", (i: { text: string; language: string }) => fenced(i.text, i.language))

const once = { type: "at", at: "2026-12-13T16:39:55.050Z" } as const
const code = { type: "code", codeFile: "triage.ts", code: "x" } as const
const creator: Creator = { name: "Triage bugs", opens: null }
const place = { scenario: "focus", project: "h/focus" } as const

export const automations = () => [
  trigger("an interval is written with its unit", { trigger: { type: "every", every: "5m" } }),
  trigger("one unit is singular", { trigger: { type: "every", every: "1h" } }),
  cron("a cron trigger is written in words", "0 9 * * 1"),
  cron("one that names only times runs every day", "0 9,18 * * *"),
  cron("every few minutes", "*/5 * * * *"),
  cron("on workdays", "30 8 * * 1-5"),
  cron("every few hours at a minute", "15 */2 * * *"),
  cron("on a day of the month", "0 0 1 * *"),
  cron("every hour", "0 * * * *"),
  cron("every few hours", "0 */6 * * *"),
  cron("every few minutes of a working day", "*/10 9-17 * * 1-5"),
  cron("at three times on the weekend", "0 8,12,18 * * 0,6"),
  cron("on two days of the month or on a day of the week", "0 9 1,15 * 5"),
  cron("on one day of the year, with names for the month and the day", "5 4 * JAN SUN"),
  cron("one that cannot be read is shown as it is", "not cron"),
  trigger("one time", { trigger: { type: "at", at: "2026-10-27T09:00" } }),
  trigger("an event", { trigger: { type: "event", server: "github", event: "push" } }),
  zoned("the page of an automation adds the time zone", {
    automation: automation({ trigger: { type: "cron", cron: "0 9 * * *" } }),
  }),
  sections("what runs first is on top, and a one-time automation whose time passed is finished", {
    automations: [
      automation({ name: "done", status: "done", lastRunAt: 1 }),
      automation({ name: "missed", status: "paused", trigger: once, nextDueAt: NOW - MINUTE, updatedAt: 2 }),
      automation({ name: "upcoming", status: "paused", trigger: once, nextDueAt: NOW + MINUTE, updatedAt: 1 }),
      automation({ name: "paused", status: "paused", updatedAt: 3 }),
      automation({ name: "later", nextDueAt: NOW + 9 * MINUTE }),
      automation({ name: "soon", nextDueAt: NOW + 6 * MINUTE }),
    ],
    now: NOW,
  }),
  sections("a section without automations is left out", { automations: [automation()], now: NOW }),
  state("an active one says when it runs next", { automation: automation({ nextDueAt: NOW + 10 * MINUTE }), now: NOW }),
  state("one that waits for an event says so", {
    automation: automation({ trigger: { type: "event", server: "github", event: "push" } }),
    now: NOW,
  }),
  state("a failed run comes first", {
    automation: automation({ nextDueAt: NOW + 10 * MINUTE, lastOutcome: "failed" }),
    now: NOW,
  }),
  state("a finished one says when it ran, also when that run failed", {
    automation: automation({ status: "done", lastRunAt: NOW - 3 * MINUTE, lastOutcome: "failed" }),
    now: NOW,
  }),
  state("a paused one that never ran says so", { automation: automation({ status: "paused" }), now: NOW }),
  next("a failed run is tried again before the next one", {
    automation: automation({ nextDueAt: NOW - MINUTE, retryAt: NOW + 5 * MINUTE }),
    now: NOW,
  }),
  next("hours are shown with their minutes", {
    automation: automation({ nextDueAt: NOW + 3 * HOUR - MINUTE / 2 }),
    now: NOW,
  }),
  next("a full hour has no minutes", { automation: automation({ nextDueAt: NOW + 3 * HOUR }), now: NOW }),
  next("days are shown with their hours", {
    automation: automation({ nextDueAt: NOW + 47 * HOUR + 59 * MINUTE }),
    now: NOW,
  }),
  next("less than a minute", { automation: automation({ nextDueAt: NOW + MINUTE / 2 }), now: NOW }),
  next("a paused one has no next run", { automation: automation({ status: "paused", nextDueAt: NOW }), now: NOW }),
  past("a time that passed", { at: NOW - 3 * MINUTE, now: NOW }),
  past("just now", { at: NOW, now: NOW }),
  counts("only successful runs", { automation: automation({ runCount: 1 }) }),
  counts("failures in a row are counted while there are any", {
    automation: automation({ runCount: 12, failures: 2 }),
  }),
  madeBy("the session that created it is named and can be opened", {
    automation: automation({ projectId: id("prj", 12), actor: { type: "session", ...sessionRef(32) } }),
    ...place,
  }),
  madeBy("a session that is gone is named as another agent and cannot be opened", {
    automation: automation({ projectId: id("prj", 12), actor: { type: "session", ...sessionRef(99) } }),
    ...place,
  }),
  madeBy("an archived creator is named as an archived agent and cannot be opened", {
    automation: automation({ projectId: id("prj", 12), actor: { type: "session", ...sessionRef(99) } }),
    ...place,
    resolved: { id: null, name: null, archived: true },
  }),
  madeBy("an archived creator with a known title keeps its title", {
    automation: automation({ projectId: id("prj", 12), actor: { type: "session", ...sessionRef(99) } }),
    ...place,
    resolved: { id: null, name: "Display Desk", archived: true },
  }),
  madeBy("one that a person created names no session", { automation: automation(), ...place }),
  target("a prompt goes to the session that created the automation", { automation: automation(), creator }),
  target("or to a new session each time", {
    automation: automation({ target: { type: "run", agent: "reviewer" } }),
    creator,
  }),
  target("an unknown send target does not show its id", {
    automation: automation({ target: { type: "send", sessionId: id("ses", 99) } }),
    creator: null,
  }),
  target("an archived send target says so", {
    automation: automation({ target: { type: "send", sessionId: id("ses", 99) } }),
    recipient: { id: null, name: null, archived: true },
    creator: null,
  }),
  target("an archived send target with a known title keeps its title", {
    automation: automation({ target: { type: "send", sessionId: id("ses", 99) } }),
    recipient: { id: null, name: "Display Desk", archived: true },
    creator: null,
  }),
  target("code sends only when it returns send", { automation: automation({ action: code }), creator }),
  target("a target that is gone is named", {
    automation: automation({ invalidTarget: "session ses_1 is archived" }),
    creator,
  }),
  target("without a target and a creator there is nothing to say", { automation: automation(), creator: null }),
  output("an archived-session send failure hides the raw id", {
    automation: automation({ lastOutput: `${id("ses", 98)} was archived; run a new session` }),
  }),
  output("a paused archived-session code failure hides the raw id", {
    automation: automation({ action: code, lastOutput: `Paused: ${id("ses", 98)} was archived; run a new session` }),
  }),
  output("a script's own output stays as it is", {
    automation: automation({
      action: code,
      lastOutput: `Paused: ${id("ses", 98)} was archived; run a new session\nchecked 3 prs`,
    }),
  }),
  buttons("an active automation offers pause and run now", {
    automation: automation(),
    now: NOW,
    targetArchived: false,
  }),
  buttons("a paused automation offers resume, run now and remove", {
    automation: automation({ status: "paused" }),
    now: NOW,
    targetArchived: false,
  }),
  buttons("a finished automation offers only remove", {
    automation: automation({ status: "done" }),
    now: NOW,
    targetArchived: false,
  }),
  buttons("a one-time automation whose time passed while paused offers only remove", {
    automation: automation({ status: "paused", trigger: once, nextDueAt: NOW - MINUTE }),
    now: NOW,
    targetArchived: false,
  }),
  buttons("a paused automation targeting an archived agent hides resume and run now", {
    automation: automation({ status: "paused" }),
    now: NOW,
    targetArchived: true,
  }),
  buttons("an active automation targeting an archived agent hides run now and offers remove", {
    automation: automation(),
    now: NOW,
    targetArchived: true,
  }),
  block("code is fenced with more backticks than it holds", { text: "a ``` b", language: "js" }),
]
