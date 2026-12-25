import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { AgentEntry, HarnessInfo } from "@vibest/schema/session"

import { BACKUP_ASK, SPEC_ASK } from "./demo-asks.ts"
import { STORIES } from "./demo-stories.ts"
import type { Mutable } from "./demo-story.ts"
import type { Computer } from "./pairing.ts"

export const DEMO_URL = "demo"

export const DEMO_MACHINE = "00000000-0000-4000-8000-000000000001"

export const DEMO_SERVER = "00000000-0000-4000-8000-000000000002"

export const DEMO_LAPTOP = "00000000-0000-4000-8000-000000000003"

export const demoId = (prefix: string, n: number) => `${prefix}_${String(n).padStart(12, "0")}DemoDemoDemoDe`

export const DEMO = {
  vibest: demoId("prj", 1),
  website: demoId("prj", 2),
  vibestOnServer: demoId("prj", 3),
  infra: demoId("prj", 4),
  notes: demoId("prj", 5),
  shop: demoId("prj", 6),
  specWriter: demoId("ses", 1),
  runner: demoId("ses", 2),
  reviewer: demoId("ses", 3),
  docs: demoId("ses", 4),
  release: demoId("ses", 5),
  flaky: demoId("ses", 6),
  backups: demoId("ses", 7),
  notesSync: demoId("ses", 8),
  bench: demoId("ses", 9),
  flags: demoId("ses", 10),
  ask: demoId("att", 1),
  backupAsk: demoId("att", 2),
  gate: demoId("aut", 1),
  digest: demoId("aut", 2),
  nightly: demoId("aut", 3),
  chats: STORIES,
}

const computer = (id: string, name: string): Computer => ({
  id,
  name,
  url: DEMO_URL,
  token: "demo",
  deviceId: "demo",
})

export const DEMO_COMPUTERS: readonly Computer[] = [
  computer(DEMO_MACHINE, "Mac mini"),
  computer(DEMO_SERVER, "Build server"),
  computer(DEMO_LAPTOP, "MacBook Pro"),
]

export const DEMO_ASLEEP: ReadonlySet<string> = new Set([DEMO_LAPTOP])

export type DemoIssue = Mutable<typeof Issue.Info.Encoded>

export type DemoAsk = Mutable<typeof Attention.Info.Encoded>

export type DemoAutomation = Mutable<typeof Automation.Info.Encoded>

const MINUTE = 60_000

const HOUR = 60 * MINUTE

const DAY = 24 * HOUR

export interface Place {
  readonly environmentId: string
  readonly projectId: string
  readonly directory: string
}

export const VIBEST: Place = { environmentId: DEMO_MACHINE, projectId: DEMO.vibest, directory: "/work/vibest" }

export const WEBSITE: Place = { environmentId: DEMO_MACHINE, projectId: DEMO.website, directory: "/work/website" }

const SHOP: Place = { environmentId: DEMO_MACHINE, projectId: DEMO.shop, directory: "/work/shop" }

export const VIBEST_ON_SERVER: Place = {
  environmentId: DEMO_SERVER,
  projectId: DEMO.vibestOnServer,
  directory: "/srv/work/vibest",
}

export const INFRA: Place = { environmentId: DEMO_SERVER, projectId: DEMO.infra, directory: "/srv/work/infra" }

export const NOTES: Place = { environmentId: DEMO_LAPTOP, projectId: DEMO.notes, directory: "/Users/ada/notes" }

export const DEMO_PLACES: readonly Place[] = [VIBEST, WEBSITE, SHOP, VIBEST_ON_SERVER, INFRA, NOTES]

export const demoProjects = (environmentId: string): readonly (typeof Project.Info.Encoded)[] =>
  DEMO_PLACES.flatMap(({ environmentId: on, projectId, directory }) =>
    on === environmentId
      ? [
          {
            projectId,
            directory,
            archivedAt: null,
            repositories: [{ path: directory, identity: `github.com/acme/${directory.split("/").at(-1)}` }],
          },
        ]
      : [],
  )

export const DEMO_BRANCHES: ReadonlyMap<string, string> = new Map([
  [DEMO.runner, "fix/live-reconnect"],
  [DEMO.reviewer, "fix/live-reconnect"],
  [DEMO.specWriter, "docs/web-ui"],
  [DEMO.bench, "main"],
  [DEMO.chats.long, "feat/faster-checkout"],
])

export const demoIssues = (now: number): DemoIssue[] => {
  const issue = (
    n: number,
    { projectId, environmentId }: Place,
    title: string,
    status: Issue.Status,
    sessionId: string,
  ): DemoIssue => ({
    issueId: demoId("iss", n),
    projectId,
    number: n,
    title,
    status,
    sessions: [{ environmentId, sessionId }],
    artifacts: n === 2 ? ["artifacts/web-ui.md"] : [],
    createdAt: now - 3 * HOUR,
    updatedAt: now - n * MINUTE,
  })

  return [
    issue(1, VIBEST, "Live state survives a reconnect", "in_progress", DEMO.runner),
    issue(2, VIBEST, "Web UI spec", "in_review", DEMO.specWriter),
    issue(3, VIBEST, "Phone app", "todo", DEMO.reviewer),
    issue(4, VIBEST, "Release notes for 1.4", "backlog", DEMO.release),
    issue(5, WEBSITE, "Install page", "done", DEMO.docs),
    issue(6, VIBEST_ON_SERVER, "First page under 200 ms", "in_progress", DEMO.bench),
    issue(7, INFRA, "Backups to a second region", "blocked", DEMO.backups),
  ]
}

export const demoAsks = (now: number): DemoAsk[] => [
  {
    attentionId: DEMO.ask,
    projectId: DEMO.vibest,
    sessionId: DEMO.specWriter,
    issueId: demoId("iss", 2),
    summary: "Approve the web UI spec?",
    ui: { type: "a2ui", source: SPEC_ASK.source },
    createdAt: now - 2 * MINUTE,
    updatedAt: now - 2 * MINUTE,
    resolvedAt: null,
  },
  {
    attentionId: DEMO.backupAsk,
    projectId: DEMO.infra,
    sessionId: DEMO.backups,
    issueId: demoId("iss", 7),
    summary: "Where should the nightly backups go?",
    ui: { type: "a2ui", source: BACKUP_ASK.source },
    createdAt: now - 8 * MINUTE,
    updatedAt: now - 8 * MINUTE,
    resolvedAt: null,
  },
]

export const demoAskUi = (attentionId: string) => (attentionId === DEMO.backupAsk ? BACKUP_ASK : SPEC_ASK).messages

export const demoAutomations = (now: number): DemoAutomation[] => [
  {
    automationId: DEMO.gate,
    name: "PR gate",
    projectId: DEMO.vibest,
    actor: { type: "session", environmentId: DEMO_MACHINE, sessionId: DEMO.release },
    trigger: { type: "every", every: "5m" },
    timeZone: "Europe/Berlin",
    action: { type: "prompt", prompt: "Check the open PR and wake me only on a result" },
    status: "active",
    nextDueAt: now + 4 * MINUTE,
    runCount: 12,
    failures: 0,
    lastRunAt: now - MINUTE,
    lastOutcome: "fired",
    lastOutput: "CI green on 431fcee",
    createdAt: now - HOUR,
    updatedAt: now - MINUTE,
  },
  {
    automationId: DEMO.digest,
    name: "Morning digest",
    projectId: DEMO.website,
    actor: { type: "user" },
    trigger: { type: "cron", cron: "0 8 * * *" },
    timeZone: "Europe/Berlin",
    action: { type: "prompt", prompt: "Summarise yesterday's merged PRs" },
    status: "paused",
    runCount: 4,
    failures: 1,
    lastRunAt: now - DAY,
    lastOutcome: "failed",
    createdAt: now - 3 * DAY,
    updatedAt: now - DAY,
  },
  {
    automationId: DEMO.nightly,
    name: "Nightly benchmark",
    projectId: DEMO.vibestOnServer,
    actor: { type: "user" },
    trigger: { type: "cron", cron: "0 2 * * *" },
    timeZone: "Europe/Berlin",
    target: { type: "run", agent: "bench" },
    action: { type: "prompt", prompt: "Run the benchmarks on main and compare them with last night" },
    status: "active",
    nextDueAt: now + 7 * HOUR,
    runCount: 31,
    failures: 0,
    lastRunAt: now - 17 * HOUR,
    lastOutcome: "fired",
    createdAt: now - 31 * DAY,
    updatedAt: now - 17 * HOUR,
  },
]

export const demoOn = <T extends { readonly projectId: string }>(items: readonly T[], environmentId: string) =>
  items.filter((each) =>
    DEMO_PLACES.some((place) => place.environmentId === environmentId && place.projectId === each.projectId),
  )

const harness = (harnessId: string, status: (typeof HarnessInfo.Encoded)["status"]): typeof HarnessInfo.Encoded => ({
  harnessId,
  binary: harnessId,
  status,
  listing: { type: "pending" },
})

const AVAILABLE = { type: "available" } as const

export const demoHarnesses = (environmentId: string): readonly (typeof HarnessInfo.Encoded)[] => [
  harness("claude", AVAILABLE),
  harness("opencode", AVAILABLE),
  harness("pi", AVAILABLE),
  harness("grok", AVAILABLE),
  harness("agy", environmentId === DEMO_SERVER ? AVAILABLE : { type: "missing", message: "agy is not installed" }),
]

export const DEMO_ROLES: readonly (typeof AgentEntry.Encoded)[] = [
  { agentId: "general", description: "Does one task from start to end", plugin: "vibest" },
  {
    agentId: "review",
    description: "Reads a change and says what is wrong with it",
    plugin: "vibest",
    harness: "opencode",
  },
  { agentId: "research", description: "Answers a question about the code; changes nothing", plugin: "vibest" },
]
