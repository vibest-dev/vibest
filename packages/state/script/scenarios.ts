import { Attention } from "@vibest/schema/attention"
import { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { Issue } from "@vibest/schema/issue"
import { Project } from "@vibest/schema/project"
import { HarnessInfo, Session } from "@vibest/schema/session"
import { Schema } from "effect"

import { harnessView } from "../src/harness-list.ts"
import {
  type AgentCard,
  agentCards,
  type FocusItem,
  focusOf,
  mergeIssues,
  openAttention,
  projectRows,
} from "../src/project-focus.ts"
import { projectGroups } from "../src/project-groups.ts"
import { projectMark } from "../src/project-mark.ts"
import { projectStatus } from "../src/project-status.ts"
import { isDisconnected, sessionKey, STATUS_LABEL, type WatchedState } from "../src/vibest-model.ts"
import {
  applyEvent,
  emptyState,
  ListOrder,
  type ListRead,
  type Lists,
  listsRead,
  withInventory,
} from "../src/watch-state.ts"

type WireIssue = typeof Issue.Info.Encoded

type WireAttention = typeof Attention.Info.Encoded

type WireSession = typeof Session.Info.Encoded

type WireEnvironment = typeof Environment.Info.Encoded

export type Step =
  | { readonly inventory: { readonly environmentId: string; readonly data: readonly WireEnvironment[] } }
  | { readonly event: Item; readonly now: number }
  | { readonly lists: Lists & { readonly environmentId: string }; readonly now: number }

export interface Fixture {
  readonly description: string
  readonly steps: readonly Step[]
  readonly issues: Readonly<Record<string, readonly WireIssue[]>>
  readonly attention: Readonly<Record<string, readonly WireAttention[]>>
  readonly expect?: unknown
}

export const CONNECTING = "Connecting…"

export const run = (fixture: Fixture): WatchedState => {
  const order = new ListOrder()
  const reads = new Map<string, ListRead>()
  let state = emptyState(CONNECTING)

  for (const step of fixture.steps) {
    if ("inventory" in step) state = withInventory(state, step.inventory)
    else if ("event" in step) {
      const { apply, read } = order.arrive(step.event)

      state = apply.reduce((next, event) => applyEvent(next, event, step.now), state)

      if (read !== null) reads.set(read.environmentId, read)
    } else {
      const { environmentId, ...lists } = step.lists
      const read = reads.get(environmentId)
      const held = read === undefined ? null : order.settle(read)

      if (read !== undefined && held !== null) state = listsRead(state, read, lists, held, step.now)
    }
  }

  return state
}

const cardOut = (card: AgentCard) => ({
  session: sessionKey(card.session.session),
  status: card.session.status,
  role: card.role,
  startedBy: card.startedBy,
  issues: card.issues.map((issue) => issue.number),
})

const itemOut = (item: FocusItem) => ({
  kind: item.kind,
  id: item.id,
  title: item.title,
  detail: item.detail,
  session: item.session === null ? null : sessionKey(item.session.session),
})

export const projections = (fixture: Fixture, state: WatchedState) => {
  const groups = projectGroups(state)

  return {
    note: state.note,
    sidebar: groups.map((group) => ({
      key: group.key,
      label: group.label,
      mark: { text: projectMark(group.name).text, color: projectMark(group.name).color },
      members: group.members.map((member) => {
        const status = projectStatus(
          group.sessions.filter((s) => s.session.environmentId === member.environmentId),
          0,
        )

        return {
          environmentId: member.environmentId,
          projectId: member.project.project.projectId,
          label: member.label,
          status,
          statusLabel: STATUS_LABEL[status],
        }
      }),
      tops: group.tops.map((s) => sessionKey(s.session)),
      sessions: group.sessions.map((s) => sessionKey(s.session)),
    })),
    projects: Object.fromEntries(
      groups.flatMap((group) =>
        group.members.map((member) => {
          const environmentId = member.environmentId
          const projectId = member.project.project.projectId

          const mine = <T extends { readonly projectId: string }>(list: readonly T[] | undefined) =>
            (list ?? []).filter((each) => each.projectId === projectId)

          const issues = mergeIssues(
            mine(fixture.issues[environmentId]),
            mine(state.issues).filter((update) => update.environmentId === environmentId),
          )

          const attention = mine(fixture.attention[environmentId]).map((ask) => ({ ...ask, environmentId }))
          const cards = agentCards(projectRows(group), issues)
          const here = (card: AgentCard) => card.session.session.environmentId === environmentId

          const focus = focusOf(
            { active: cards.active.filter(here), finished: cards.finished.filter(here) },
            issues,
            attention,
          )

          return [
            `${environmentId}:${projectId}`,
            {
              cards: { active: cards.active.map(cardOut), finished: cards.finished.map(cardOut) },
              focus: {
                status: focus.status,
                headline: focus.headline,
                needsYou: focus.needsYou.map(itemOut),
                toReview: focus.toReview.map(itemOut),
                working: focus.working.map(itemOut),
              },
            },
          ]
        }),
      ),
    ),
    attention: openAttention(groups, (member) =>
      (fixture.attention[member.environmentId] ?? [])
        .filter((ask) => ask.projectId === member.project.project.projectId)
        .map((ask) => ({ ...ask, environmentId: member.environmentId })),
    ).map(({ ask, group }) => ({
      group: group.key,
      environmentId: ask.environmentId,
      projectId: ask.projectId,
      attentionId: ask.attentionId,
      disconnected: isDisconnected(state, ask.environmentId),
    })),
    harnesses: [
      ...(state.localEnvironmentId === null ? [] : [state.localEnvironmentId]),
      ...state.environments.map((e) => e.environmentId),
    ].map((environmentId) => {
      const view = harnessView(state, state.harnesses, environmentId)

      return { environmentId, loading: view.loading, failed: view.failed, harnesses: view.harnesses }
    }),
    replies: state.replies.map((each) => ({ session: sessionKey(each), id: each.reply.id, reply: each.reply.reply })),
  }
}

const check =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (value: I): I => {
    Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value)

    return value
  }

export const id = (prefix: string, n: number) => `${prefix}_${n.toString(16).padStart(12, "0")}FixtureFixture`

export const LOCAL = "00000000-0000-4000-8000-000000000001"
export const MINI = "00000000-0000-4000-8000-000000000002"
export const DEVBOX = "00000000-0000-4000-8000-000000000003"

const NOW = 1_800_000_000_000
const MIN = 60_000
const DAY = 1440 * MIN

const beganInOrder = (n: number) => NOW - DAY + n * MIN

const environment = (
  environmentId: string,
  name: string,
  status: WireEnvironment["status"],
  more: Partial<WireEnvironment> = {},
): WireEnvironment =>
  check(Environment.Info)({ name, environmentId, target: { type: "ssh", destination: name }, status, ...more })

const project = (n: number, directory: string, identities: readonly (string | null)[]) =>
  check(Project.Info)({
    projectId: id("prj", n),
    directory,
    archivedAt: null,
    repositories: identities.map((identity, i) => ({
      path: identities.length > 1 ? `${directory}/r${i}` : directory,
      identity,
    })),
  })

interface SessionSpec {
  readonly n: number
  readonly project: number
  readonly environmentId?: string
  readonly title: string
  readonly agent?: string
  readonly parent?: number | null
  readonly activeAt: number
  readonly hc?: boolean
  readonly state?: WireSession["state"]
  readonly harness?: string
  readonly model?: string
  readonly directory?: string
  readonly turnStartedAt?: number
}

const session = (spec: SessionSpec): WireSession =>
  check(Session.Info)({
    environmentId: spec.environmentId ?? LOCAL,
    sessionId: id("ses", spec.n),
    projectId: id("prj", spec.project),
    parentSessionId: spec.parent == null ? null : id("ses", spec.parent),
    title: spec.title,
    agent: spec.agent ?? "general",
    harness: spec.harness ?? "pi",
    provider: null,
    model: spec.model ?? null,
    runtime: spec.hc === true ? "hc" : "herdr",
    directory: spec.directory ?? "/work",
    terminal: spec.hc === true ? { runtime: "hc", target: { address: `t${spec.n}` } } : null,
    to: [],
    task: null,
    execution: null,
    state: spec.state ?? "running",
    createdAt: beganInOrder(spec.n),
    activeAt: spec.activeAt,
    ...(spec.turnStartedAt !== undefined && { turnStartedAt: spec.turnStartedAt }),
  })

const status = (n: number, value: (typeof Session.Status.Encoded)["status"], branch = "", environmentId = LOCAL) =>
  check(Session.Status)({
    environmentId,
    sessionId: id("ses", n),
    status: value,
    git: branch === "" ? null : { type: "known", branch, pushed: true, saved: true, why: "" },
  })

type WireHarnessStatus = (typeof HarnessInfo.Encoded)["status"]

const harness = (harnessId: string, status: WireHarnessStatus) =>
  check(HarnessInfo)({ harnessId, binary: harnessId, status, listing: { type: "pending" } })

const AVAILABLE: WireHarnessStatus = { type: "available" }

const SETUP: WireHarnessStatus = {
  type: "setup",
  message: "claude needs a sign-in",
  setup: ["vibest", "harness", "setup", "claude"],
}

type Item = typeof EventStream.Item.Encoded

type Body = Item extends infer Each
  ? Each extends Item
    ? Omit<Each, "eventId" | "createdAt" | "environmentId">
    : never
  : never

const eventsOf = () => {
  let count = 0

  return (body: Body, environmentId = LOCAL): Item => {
    count += 1

    const item: Item = { ...body, eventId: id("evt", count), createdAt: count, environmentId }

    return check(EventStream.Item)(item)
  }
}

export const issue = (
  n: number,
  projectN: number,
  status: WireIssue["status"],
  sessions: readonly number[],
  updatedAt = 1,
) =>
  check(Issue.Info)({
    issueId: id("iss", n),
    projectId: id("prj", projectN),
    number: n,
    title: `Issue ${n}`,
    status,
    sessions: sessions.map((s) => ({ environmentId: LOCAL, sessionId: id("ses", s) })),
    artifacts: [],
    createdAt: 1,
    updatedAt,
  })

const ask = (n: number, projectN: number, sessionN: number | null, summary: string, resolvedAt: number | null = null) =>
  check(Attention.Info)({
    attentionId: id("att", n),
    projectId: id("prj", projectN),
    sessionId: sessionN === null ? null : id("ses", sessionN),
    issueId: null,
    summary,
    ui: null,
    createdAt: 1,
    updatedAt: 1,
    resolvedAt,
  })

const lists = (environmentId: string, more: Partial<Lists>, now = NOW): Step => ({
  lists: { environmentId, projects: [], sessions: [], statuses: [], harnesses: [], ...more },
  now,
})

const connected = (event: ReturnType<typeof eventsOf>, environmentId: string, now = NOW): Step => ({
  event: event({ type: "server.connected", data: { stream: `s${environmentId.slice(-1)}` } }, environmentId),
  now,
})

const ago = (minutes: number) => NOW - minutes * MIN

const machines = (): Fixture => {
  const event = eventsOf()

  const main = (n: number, p: number, minutes: number, environmentId = LOCAL) =>
    session({
      n,
      project: p,
      environmentId,
      title: "Plan the release",
      agent: "coordinator",
      activeAt: ago(minutes),
      hc: true,
    })

  const helper = (n: number, p: number, parent: number, title: string, minutes: number, environmentId = LOCAL) =>
    session({ n, project: p, environmentId, title, parent, activeAt: ago(minutes) })

  return {
    description:
      "One repository merged across this machine and mac-mini (this machine first), a fork kept apart and both named by owner, a project of two repositories named after its folder, one without a remote named after its folder, a project only mac-mini has; every machine's sessions newest first; the loudest status per member, and blocked while attention is open.",
    steps: [
      {
        inventory: {
          environmentId: LOCAL,
          data: [
            environment(MINI, "mac-mini", "connected", { here: [{ runtime: "hc", visible: true, as: "mini-hc" }] }),
            environment(DEVBOX, "devbox", "unreachable", {
              why: "devbox runs an older vibest; run vibest upgrade there",
            }),
          ],
        },
      },
      connected(event, LOCAL),
      lists(LOCAL, {
        projects: [
          project(1, "/Users/me/code/vibest", ["github.com/acme/vibest"]),
          project(3, "/Users/me/forks/vibest", ["github.com/me/vibest"]),
          project(4, "/Users/me/work/shop", ["git.example.com/shop/web", "git.example.com/shop/api"]),
          project(5, "/Users/me/notes", [null]),
        ],
        sessions: [
          main(1, 1, 1),
          helper(2, 1, 1, "Fix slow session list", 3),
          helper(3, 1, 1, "Review web hub PR", 12),
          main(6, 3, 300),
          main(7, 4, 30),
          helper(8, 4, 7, "Checkout page copy", 5),
          main(9, 5, 600),
        ],
        statuses: [
          status(1, "working", "main"),
          status(2, "working", "feat/fix-slow-session-list"),
          status(3, "idle", "feat/review-web-hub-pr"),
          status(6, "idle", "main"),
          status(7, "idle", "main"),
          status(8, "blocked", "feat/checkout-page-copy"),
          status(9, "idle", "main"),
        ],
        harnesses: [harness("pi", AVAILABLE), harness("claude", { type: "missing", message: "claude is not on PATH" })],
        localKind: "laptop",
      }),
      connected(event, MINI),
      lists(MINI, {
        projects: [project(2, "/Volumes/SSD/vibest", ["github.com/acme/vibest"]), project(6, "/srv/tool", ["h/tool"])],
        sessions: [main(4, 2, 40, MINI), helper(5, 2, 4, "Loopback WebSocket for Watch", 2, MINI)],
        statuses: [status(4, "idle", "main", MINI), status(5, "working", "feat/loopback", MINI)],
        harnesses: [
          harness("pi", {
            type: "outdated",
            message: "pi needs an update",
            update: ["vibest", "harness", "upgrade", "pi"],
          }),
        ],
      }),
    ],
    issues: {},
    attention: { [LOCAL]: [ask(1, 5, null, "Pick a notes layout")] },
  }
}

const focus = (): Fixture => {
  const event = eventsOf()

  const agent = (
    n: number,
    p: number,
    title: string,
    minutes: number,
    parent: number | null,
    agentName = "coordinator",
  ) => session({ n, project: p, title, agent: agentName, parent, activeAt: ago(minutes), hc: true })

  return {
    description:
      "Agents ordered by their own status, the stuck first, the finished set apart, each with who started it, its role and its issues; the focus says first what waits for the person, then what is ready to review, then what is working; and says so when nothing needs the person; a project with one working and one done agent reads Working.",
    steps: [
      { inventory: { environmentId: LOCAL, data: [] } },
      connected(event, LOCAL),
      lists(LOCAL, {
        projects: [
          project(11, "/work/cards", ["h/cards"]),
          project(12, "/work/focus", ["h/focus"]),
          project(13, "/work/quiet", ["h/quiet"]),
          project(14, "/work/idle", ["h/idle"]),
        ],
        sessions: [
          agent(21, 11, "Helper A", 5, 99, "helper"),
          agent(22, 11, "Helper B", 1, 99),
          agent(23, 11, "Reviewer", 3, 22),
          agent(24, 11, "Helper D", 9, 99),
          agent(31, 12, "Asker", 1, 99),
          agent(32, 12, "Stuck", 2, 99),
          agent(33, 12, "Finisher", 3, 99),
          agent(34, 12, "Old", 4, 99),
          agent(35, 12, "Runner", 5, 99),
          agent(41, 13, "Runner", 1, null),
          agent(42, 13, "Old", 2, null),
          agent(51, 14, "Old", 1, null),
        ],
        statuses: [
          status(21, "idle"),
          status(22, "working"),
          status(23, "idle"),
          status(24, "blocked"),
          status(31, "working"),
          status(32, "blocked"),
          status(33, "idle"),
          status(34, "idle"),
          status(35, "working"),
          status(41, "working"),
          status(42, "done"),
          status(51, "idle"),
        ],
      }),
    ],
    issues: {
      [LOCAL]: [
        issue(2, 11, "in_progress", [21]),
        issue(1, 11, "in_progress", [22]),
        issue(3, 11, "in_progress", [21]),
        issue(4, 12, "in_progress", [31]),
        issue(5, 12, "in_review", [33]),
        issue(6, 12, "done", [34]),
      ],
    },
    attention: { [LOCAL]: [ask(2, 12, 31, "Which branch?")] },
  }
}

const live = (): Fixture => {
  const event = eventsOf()

  const s = (n: number, title: string, more: Partial<SessionSpec> = {}) =>
    session({ n, project: 7, title, activeAt: NOW, ...more })

  return {
    description:
      "Events that arrive while a list read is out are held and applied after it in order, so an older listed row never replaces a newer event; an environment going unreachable drops its harness list and keeps its asks, marked disconnected, and its reconnect reads again; a stopped session and a removed project leave the state; turn replies, issue updates and harness updates are kept.",
    steps: [
      {
        inventory: {
          environmentId: LOCAL,
          data: [
            environment(MINI, "mac-mini", "connected", { here: [{ runtime: "hc", visible: true, as: "mini-hc" }] }),
          ],
        },
      },
      connected(event, LOCAL, NOW),
      { event: event({ type: "session.updated", data: { session: s(1, "Newer title") } }), now: NOW + 1 },
      { event: event({ type: "session.status", data: { status: status(1, "working", "main") } }), now: NOW + 1 },
      lists(
        LOCAL,
        {
          projects: [project(7, "/work/live", ["h/live"]), project(8, "/work/gone", ["h/gone"])],
          sessions: [s(1, "Listed title"), s(2, "Will stop"), s(3, "Gone project", { project: 8 })],
          statuses: [status(1, "idle"), status(2, "working")],
          harnesses: [harness("pi", AVAILABLE)],
          localKind: "mac-studio",
        },
        NOW + 2,
      ),
      { event: event({ type: "issue.updated", data: { issue: issue(7, 7, "in_review", [1], 9) } }), now: NOW + 3 },
      {
        event: event({
          type: "session.execution.completed",
          data: { sessionId: id("ses", 1), executionId: 1, reply: "Opened the PR" },
          durable: { aggregateId: id("ses", 1), seq: 1, version: 1 },
        }),
        now: NOW + 3,
      },
      { event: event({ type: "harness.updated", data: { harness: harness("claude", SETUP) } }), now: NOW + 3 },
      {
        event: event({ type: "session.updated", data: { session: s(2, "Will stop", { state: "stopped" }) } }),
        now: NOW + 4,
      },
      { event: event({ type: "project.removed", data: { projectId: id("prj", 8) } }), now: NOW + 4 },
      connected(event, MINI, NOW + 5),
      lists(
        MINI,
        { projects: [project(9, "/srv/asleep", ["h/asleep"])], harnesses: [harness("pi", AVAILABLE)] },
        NOW + 5,
      ),
      {
        event: event({
          type: "environment.updated",
          data: { environment: environment(MINI, "mac-mini", "unreachable", { why: "mac-mini is asleep" }) },
        }),
        now: NOW + 6,
      },
      connected(event, LOCAL, NOW + 7),
      { event: event({ type: "session.status", data: { status: status(1, "done", "main") } }), now: NOW + 7 },
      lists(
        LOCAL,
        {
          projects: [project(7, "/work/live", ["h/live"])],
          sessions: [s(1, "Newer title")],
          statuses: [status(1, "working", "main")],
          harnesses: [harness("pi", AVAILABLE), harness("claude", SETUP)],
          localKind: "mac-studio",
        },
        NOW + 8,
      ),
    ],
    issues: {},
    attention: { [MINI]: [ask(37, 9, null, "Restart the build?")] },
  }
}

const attention = (): Fixture => {
  const event = eventsOf()

  return {
    description:
      "Open attention across projects and machines, in sidebar order: groups as their projects arrived, this machine's member before mac-mini's, each list in the order it was read; a resolved ask is left out.",
    steps: [
      { inventory: { environmentId: LOCAL, data: [environment(MINI, "mac-mini", "connected")] } },
      connected(event, MINI, NOW),
      lists(MINI, { projects: [project(23, "/srv/app", ["h/app"]), project(24, "/srv/tool", ["h/tool"])] }),
      connected(event, LOCAL, NOW),
      lists(LOCAL, { projects: [project(21, "/work/app", ["h/app"]), project(22, "/work/notes", [null])] }),
    ],
    issues: {},
    attention: {
      [LOCAL]: [
        ask(31, 21, null, "Ship the app?"),
        ask(32, 22, null, "Which notes layout?"),
        ask(33, 21, null, "Already answered", NOW),
        ask(34, 21, null, "And the changelog?"),
      ],
      [MINI]: [ask(35, 24, null, "Tool release?"), ask(36, 23, null, "App on mac-mini?")],
    },
  }
}

const overview = (): Fixture => {
  const event = eventsOf()

  const agent = (
    n: number,
    title: string,
    harnessId: string,
    model: string,
    minutes: number,
    directory = "/work/shop",
  ) =>
    session({
      n,
      project: 61,
      title,
      harness: harnessId,
      model,
      directory,
      activeAt: NOW,
      turnStartedAt: ago(minutes),
      hc: true,
    })

  return {
    description: "A project on GitHub with three agents at work, each since its own time, and one question waiting.",
    steps: [
      { inventory: { environmentId: LOCAL, data: [] } },
      connected(event, LOCAL),
      lists(LOCAL, {
        projects: [project(61, "/work/shop", ["github.com/maple-goods/shop"])],
        sessions: [
          agent(61, "Add gift cards to checkout", "claude", "Opus 5.6", 18, "/work/worktrees/checkout-retry"),
          agent(62, "Check the order emails", "grok", "Grok 4.7", 6),
          agent(63, "Speed up product search", "codex", "GPT 6.3", 2),
        ],
        statuses: [status(61, "working"), status(62, "working"), status(63, "working")],
      }),
    ],
    issues: {},
    attention: { [LOCAL]: [ask(61, 61, 63, "Which carrier should the cart ask for prices?")] },
  }
}

export const fixtures = () =>
  ({
    machines: machines(),
    focus: focus(),
    live: live(),
    attention: attention(),
    overview: overview(),
  }) satisfies Record<string, Fixture>

export const computed = (fixture: Fixture): Fixture => ({ ...fixture, expect: projections(fixture, run(fixture)) })
