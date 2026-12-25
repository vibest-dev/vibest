import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import { EventStream } from "@vibest/schema/event-stream"
import { PROJECT_HEADER } from "@vibest/schema/headers"
import { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import { Effect, Layer, Predicate, Queue, Schema, Stream } from "effect"
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http"

import { type AppServices, clientLayer, LiveEvents, RemoteTarget, SignedOut } from "./api.ts"
import { demoChat } from "./demo-chat.ts"
import { STORIES, storyOf, tellStories } from "./demo-stories.ts"
import { storyteller, type Mutable, type Part, type SessionInfo, type Story, tellTurn } from "./demo-story.ts"

export const DEMO_URL = "demo"

export const DEMO_MACHINE = "00000000-0000-4000-8000-000000000001"

const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(12, "0")}DemoDemoDemoDe`

export const DEMO = {
  vibest: id("prj", 1),
  website: id("prj", 2),
  shop: id("prj", 3),
  specWriter: id("ses", 1),
  runner: id("ses", 2),
  reviewer: id("ses", 3),
  docs: id("ses", 4),
  ask: id("att", 1),
  gate: id("aut", 1),
  digest: id("aut", 2),
  chats: STORIES,
}

const project = (projectId: string, directory: string): typeof Project.Info.Encoded => ({
  projectId,
  directory,
  archivedAt: null,
  repositories: [{ path: directory, identity: `github.com/acme/${directory.split("/").at(-1)}` }],
})

const MINUTE = 60_000

const session = (sessionId: string, projectId: string, title: string, minutesAgo: number): SessionInfo => ({
  environmentId: DEMO_MACHINE,
  sessionId,
  projectId,
  parentSessionId: null,
  title,
  agent: "general",
  harness: "pi",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: "/work/vibest",
  terminal: null,
  to: [],
  task: null,
  execution: null,
  state: "running",
  createdAt: Date.now() - 90 * MINUTE,
  activeAt: Date.now() - minutesAgo * MINUTE,
})

const ASK_UI = `<a2ui>
q = Text("The spec is in artifacts/web-ui.md. Approve it?")
yes = Button(Text("Approve"), action=Event("reply", userMessage="Approved: implement the spec"), variant="primary")
changes = Button(Text("Ask for changes"), action=Event("reply", userMessage="Not yet: tighten the sections on live state"))
drop = Button(Text("Delete the draft"), action=Event("reply", userMessage="Delete the draft and stop"))
root = Column([q, Row([yes, changes, drop])])
</a2ui>`

const ASK_UI_MESSAGES = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [
        { id: "q", component: "Text", text: "The spec is in artifacts/web-ui.md. Approve it?" },
        {
          id: "yes",
          component: "Button",
          child: "yes_label",
          variant: "primary",
          action: { event: { name: "reply", userMessage: "Approved: implement the spec" } },
        },
        {
          id: "changes",
          component: "Button",
          child: "changes_label",
          action: { event: { name: "reply", userMessage: "Not yet: tighten the sections on live state" } },
        },
        {
          id: "drop",
          component: "Button",
          child: "drop_label",
          action: { event: { name: "reply", userMessage: "Delete the draft and stop" } },
        },
        { id: "yes_label", component: "Text", text: "Approve" },
        { id: "changes_label", component: "Text", text: "Ask for changes" },
        { id: "drop_label", component: "Text", text: "Delete the draft" },
        { id: "row", component: "Row", children: ["yes", "changes", "drop"] },
        { id: "root", component: "Column", children: ["q", "row"] },
      ],
    },
  },
]

const decodeEvent = Schema.decodeUnknownSync(EventStream.Item)

const Body = Schema.Struct({
  status: Schema.optionalKey(Issue.Status),
  attentionId: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
})

type Body = typeof Body.Type

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Body))

type DemoEvent =
  | { readonly type: "session.status"; readonly data: { readonly status: typeof Session.Status.Encoded } }
  | { readonly type: "session.updated"; readonly data: { readonly session: typeof Session.Info.Encoded } }
  | {
      readonly type: "session.transcript.changed" | "session.request.changed" | "session.chat.changed"
      readonly data: { readonly sessionId: string }
    }

export const makeDemo = () => {
  const now = Date.now()

  const full = new Map<string, Part>()
  const tell = storyteller(full)

  const runner = storyOf(
    { ...session(DEMO.runner, DEMO.vibest, "Live state", 1), task: "Make the live state survive a reconnect" },
    "working",
  )

  tellTurn(
    runner,
    {
      startedAt: now - 4 * MINUTE,
      said: [{ messageId: 1, text: "Make the live state survive a reconnect, then run the tests." }],
      runs: true,
    },
    [
      tell.read("packages/app-api/src/live.ts", "export class LiveStore {"),
      tell.say("Read the live store and the reconnect loop"),
      tell.search("LiveStore", "packages/app-api/src/live.ts"),
      tell.say("Wrote a failing test for a dropped stream"),
      tell.say("Kept the cached state with a stale note"),
      tell.run("pnpm check", "Tasks: 214 successful", 41),
      tell.say("Ran the web and phone tests"),
    ],
  )

  const specWriter = storyOf({ ...session(DEMO.specWriter, DEMO.vibest, "Spec writer", 2), needs: "answer" }, "idle")

  tellTurn(
    specWriter,
    { startedAt: now - 5 * MINUTE, said: [{ messageId: 1, text: "Write the web UI spec for I-2." }] },
    [tell.say("The spec is in artifacts/web-ui.md. I asked you to approve it.")],
  )

  const reviewer = storyOf(
    {
      ...session(DEMO.reviewer, DEMO.vibest, "Reviewer", 12),
      needs: "look",
      execution: {
        executionId: 1,
        outcome: "completed",
        summary: "Approved with two nits",
        endedAt: now - 12 * MINUTE,
      },
    },
    "idle",
  )

  tellTurn(reviewer, { startedAt: now - 13 * MINUTE, said: [] }, [
    tell.say("Approved with two nits: rename a hook, drop a comment."),
  ])

  const docs = storyOf({ ...session(DEMO.docs, DEMO.website, "Docs", 45), directory: "/work/website" }, "idle")

  tellTurn(docs, { startedAt: now - 46 * MINUTE, said: [] }, [tell.say("The install page is live.")])

  const stories: readonly Story[] = [
    specWriter,
    runner,
    reviewer,
    docs,
    ...tellStories(tell, { environmentId: DEMO_MACHINE, projectId: DEMO.shop, now }),
  ]

  const sessions = stories.map(({ info }) => info)
  const statuses = new Map<string, AgentStatus>(stories.map(({ info, status }) => [info.sessionId, status]))

  const issue = (n: number, projectId: string, title: string, status: Issue.Status, sessionId: string) => ({
    issueId: id("iss", n),
    projectId,
    number: n,
    title,
    status,
    sessions: [{ environmentId: DEMO_MACHINE, sessionId }],
    artifacts: n === 2 ? ["artifacts/web-ui.md"] : [],
    createdAt: now - 3 * 60 * MINUTE,
    updatedAt: now - n * MINUTE,
  })

  const issues: Array<Mutable<typeof Issue.Info.Encoded>> = [
    issue(1, DEMO.vibest, "Live state survives a reconnect", "in_progress", DEMO.runner),
    issue(2, DEMO.vibest, "Web UI spec", "in_review", DEMO.specWriter),
    issue(3, DEMO.vibest, "Phone app", "todo", DEMO.reviewer),
    issue(4, DEMO.website, "Install page", "done", DEMO.docs),
  ]

  const asks: Array<Mutable<typeof Attention.Info.Encoded>> = [
    {
      attentionId: DEMO.ask,
      projectId: DEMO.vibest,
      sessionId: DEMO.specWriter,
      issueId: id("iss", 2),
      summary: "Approve the web UI spec?",
      ui: { type: "a2ui", source: ASK_UI },
      createdAt: now - 2 * MINUTE,
      updatedAt: now - 2 * MINUTE,
      resolvedAt: null,
    },
  ]

  const automations: Array<Mutable<typeof Automation.Info.Encoded>> = [
    {
      automationId: DEMO.gate,
      name: "PR gate",
      projectId: DEMO.vibest,
      actor: { type: "user" },
      trigger: { type: "every", every: "5m" },
      timeZone: "UTC",
      action: { type: "prompt", prompt: "Check the open PR and wake me only on a result" },
      status: "active",
      nextDueAt: now + 4 * MINUTE,
      runCount: 12,
      failures: 0,
      lastRunAt: now - MINUTE,
      lastOutcome: "fired",
      lastOutput: "CI green on 431fcee",
      createdAt: now - 60 * MINUTE,
      updatedAt: now - MINUTE,
    },
    {
      automationId: DEMO.digest,
      name: "Morning digest",
      projectId: DEMO.website,
      actor: { type: "user" },
      trigger: { type: "cron", cron: "0 8 * * *" },
      timeZone: "UTC",
      action: { type: "prompt", prompt: "Summarise yesterday's merged PRs" },
      status: "paused",
      runCount: 4,
      failures: 1,
      createdAt: now - 3 * 24 * 60 * MINUTE,
      updatedAt: now - 24 * 60 * MINUTE,
    },
  ]

  const subscribers = new Set<Queue.Queue<EventStream.Item>>()
  let eventCount = 1

  const push = (event: DemoEvent) => {
    eventCount += 1

    const item = decodeEvent({
      eventId: id("evt", eventCount),
      createdAt: Date.now(),
      environmentId: DEMO_MACHINE,
      ...event,
    })

    for (const queue of subscribers) Queue.offerUnsafe(queue, item)
  }

  const setNeeds = (sessionId: string, needs: Session.Needs | null) => {
    const found = sessions.find((s) => s.sessionId === sessionId)

    if (found === undefined) return
    found.needs = needs
    push({ type: "session.updated", data: { session: { ...found } } })
  }

  const setStatus = (sessionId: string, status: AgentStatus) => {
    statuses.set(sessionId, status)
    push({ type: "session.status", data: { status: { environmentId: DEMO_MACHINE, sessionId, status, git: null } } })
  }

  const chat = demoChat({
    stories,
    full,
    tell,
    statusOf: (sessionId) => statuses.get(sessionId) ?? "idle",
    setStatus,
    setNeeds,
    changed: (type, sessionId) => push({ type, data: { sessionId } }),
  })

  const page = <T>(data: readonly T[]) => ({ data, cursor: {} })

  const route = (
    method: string,
    path: string,
    projectHeader: string | undefined,
    body: Body,
  ): readonly [number, object] => {
    const [, , resource, key, action] = path.split("/")
    const sessionsOf = () => sessions.map((s) => ({ ...s }))

    switch (`${method} ${resource}${key === undefined ? "" : "/:id"}${action === undefined ? "" : `/${action}`}`) {
      case "GET environment":
        return [200, { environmentId: DEMO_MACHINE, guests: [], ...page([]) }]
      case "GET project":
        return [
          200,
          page([
            project(DEMO.vibest, "/work/vibest"),
            project(DEMO.website, "/work/website"),
            project(DEMO.shop, "/work/shop"),
          ]),
        ]
      case "GET session":
        return [200, { ...page(sessionsOf()), environments: [] }]
      case "GET session/:id":
        return key === "status"
          ? [
              200,
              Object.fromEntries(
                sessions.map((s) => [
                  s.sessionId,
                  {
                    environmentId: DEMO_MACHINE,
                    sessionId: s.sessionId,
                    status: statuses.get(s.sessionId) ?? "idle",
                    git: null,
                  },
                ]),
              ),
            ]
          : [200, { session: sessions.find((s) => s.sessionId === key), reply: null }]
      case "POST session/:id/mark-seen":
        setNeeds(key!, null)

        return [200, { sessionId: key!, environmentId: DEMO_MACHINE }]
      case "GET harness":
        return [200, page([])]
      case "GET server/:id":
        return [200, { version: "demo" }]
      case "GET attention":
        return [200, page(asks.filter((a) => a.projectId === projectHeader))]
      case "POST attention/:id": {
        const ask = asks.find((a) => a.attentionId === body.attentionId)

        if (ask === undefined) return [404, { message: "no such request" }]
        ask.resolvedAt = Date.now()

        if (body.message !== undefined && ask.sessionId !== null) chat.deliver(ask.sessionId, body.message)
        else if (ask.sessionId !== null) setNeeds(ask.sessionId, null)

        return [200, page([ask])]
      }

      case "GET issue":
        return [200, page(issues.filter((i) => i.projectId === projectHeader))]
      case "GET issue/:id": {
        const found = issues.find((i) => i.issueId === key)

        return found === undefined
          ? [404, { message: "no such issue" }]
          : [
              200,
              {
                issue: found,
                sessions: sessions.filter((s) => found.sessions.some((r) => r.sessionId === s.sessionId)),
              },
            ]
      }

      case "PATCH issue/:id": {
        const found = issues.find((i) => i.issueId === key)

        if (found === undefined) return [404, { message: "no such issue" }]
        found.status = body.status ?? found.status
        found.updatedAt = Date.now()

        return [200, found]
      }

      case "GET automation":
        return [200, page(automations)]
      case "POST automation/:id/pause":
      case "POST automation/:id/resume":
      case "POST automation/:id/run-now": {
        const found = automations.find((a) => a.automationId === key)

        if (found === undefined) return [404, { message: "no such automation" }]

        if (action === "pause") found.status = "paused"

        if (action === "resume") found.status = "active"

        if (action === "run-now")
          Object.assign(found, { runCount: found.runCount + 1, lastRunAt: Date.now(), lastOutcome: "fired" })

        return [200, found]
      }

      default:
        return [404, { message: `the demo has no answer for ${method} ${path}` }]
    }
  }

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url, "http://demo")
      const query = new URLSearchParams(UrlParams.toString(request.urlParams))

      const body = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : "{}"

      const [status, json] = /^\/api\/experimental\/attention\/[^/]+\/ui$/.test(url.pathname)
        ? [200, { type: "a2ui", messages: ASK_UI_MESSAGES }]
        : (chat.route(request.method, url.pathname, query, body) ??
          route(request.method, url.pathname, request.headers[PROJECT_HEADER], decodeBody(body)))

      return HttpClientResponse.fromWeb(
        request,
        status === 204
          ? new Response(null, { status })
          : new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }),
      )
    }),
  )

  const events = Layer.succeed(LiveEvents, {
    subscribe: Stream.unwrap(
      Effect.map(Queue.unbounded<EventStream.Item>(), (queue) => {
        subscribers.add(queue)
        Queue.offerUnsafe(
          queue,
          decodeEvent({
            eventId: id("evt", 1),
            createdAt: now,
            environmentId: DEMO_MACHINE,
            type: "server.connected",
            data: { stream: "demo" },
          }),
        )

        return Stream.fromQueue(queue).pipe(Stream.ensuring(Effect.sync(() => subscribers.delete(queue))))
      }),
    ),
    writing: (sessionId) =>
      Stream.unwrap(
        Effect.map(Queue.unbounded<Transcript.Live>(), (queue) => {
          const stop = chat.watch(sessionId, (live) => Queue.offerUnsafe(queue, live))

          return Stream.fromQueue(queue).pipe(Stream.ensuring(Effect.sync(stop)))
        }),
      ),
  })

  const layer = (signedOut: SignedOut["Service"]): Layer.Layer<AppServices> =>
    Layer.merge(
      clientLayer.pipe(
        Layer.provide([
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.succeed(SignedOut, signedOut),
          Layer.succeed(RemoteTarget, { url: "http://demo" }),
        ]),
      ),
      events,
    )

  return { layer, push }
}
