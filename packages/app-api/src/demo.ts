import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import { Chat } from "@vibest/schema/chat"
import { EventStream } from "@vibest/schema/event-stream"
import { PROJECT_HEADER } from "@vibest/schema/headers"
import { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import type { Turn } from "@vibest/schema/turn"
import type { Vcs } from "@vibest/schema/vcs"
import { Effect, Layer, Predicate, Queue, Schema, Stream } from "effect"
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http"

import { type AppServices, clientLayer, LiveEvents, RemoteTarget, SignedOut } from "./api.ts"

export const DEMO_URL = "demo"

export const DEMO_MACHINE = "00000000-0000-4000-8000-000000000001"

const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(12, "0")}DemoDemoDemoDe`

export const DEMO = {
  vibest: id("prj", 1),
  website: id("prj", 2),
  specWriter: id("ses", 1),
  runner: id("ses", 2),
  reviewer: id("ses", 3),
  docs: id("ses", 4),
  ask: id("att", 1),
  gate: id("aut", 1),
  digest: id("aut", 2),
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

type SessionInfo = typeof Session.Info.Encoded

type Message = typeof Transcript.Message.Encoded

type Part = typeof Transcript.Part.Encoded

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

const text = (value: string): Part => ({ type: "text", text: value })

const tool = (ref: string, toolName: string, title: string, output: string): Part => ({
  type: "dynamic-tool",
  toolName,
  toolCallId: ref,
  input: { command: title },
  state: "output-available" as const,
  output,
  callProviderMetadata: { vibest: { ref, size: output.length, title, kind: "command" } },
})

const reasoning = (ref: string, value: string): Part => ({
  type: "reasoning",
  text: value,
  providerMetadata: { vibest: { ref, size: value.length } },
})

const message = (n: number, role: "user" | "assistant", parts: readonly Part[]): Message => ({
  id: `m${n}`,
  role,
  metadata: { harness: "pi" },
  parts: [...parts],
})

const summary = (part: Part): Part => (part.type === "reasoning" ? { ...part, text: "" } : part)

const PAGE = 4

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
  text: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Issue.Status),
  attentionId: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
})

type Body = typeof Body.Type

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Body))

const decodeControl = Schema.decodeUnknownSync(Schema.fromJsonString(Chat.Control))

const CHAT_PATH = /^\/api\/experimental\/session\/([^/]+)\/chat$/

const MODELS = [
  { modelId: "glm-5.4", name: "GLM 5.4", default: true, provider: "zai" },
  { modelId: "glm-5.4-air", name: "GLM 5.4 Air", default: false, provider: "zai" },
]

const CHAT: Chat.Info = {
  model: { provider: "zai", model: "glm-5.4" },
  effort: "high",
  efforts: ["low", "medium", "high"],
  context: { tokens: 42_000, window: 200_000 },
  commands: [
    { name: "compact", description: "Compact the conversation" },
    { name: "review", description: "Review the changes" },
  ],
  terminalCommands: ["login", "quit"],
  changes: "session",
  controls: [],
}

type DemoEvent =
  | { readonly type: "session.status"; readonly data: { readonly status: typeof Session.Status.Encoded } }
  | { readonly type: "session.updated"; readonly data: { readonly session: typeof Session.Info.Encoded } }
  | { readonly type: "session.transcript.changed"; readonly data: { readonly sessionId: string } }
  | { readonly type: "session.chat.changed"; readonly data: { readonly sessionId: string } }

export const makeDemo = () => {
  const now = Date.now()

  const sessions: Array<Mutable<typeof Session.Info.Encoded>> = [
    { ...session(DEMO.specWriter, DEMO.vibest, "Spec writer", 2), needs: "answer" },
    { ...session(DEMO.runner, DEMO.vibest, "Live state", 1), task: "Make the live state survive a reconnect" },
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
    { ...session(DEMO.docs, DEMO.website, "Docs", 45), directory: "/work/website" },
  ]

  const statuses = new Map<string, AgentStatus>([
    [DEMO.specWriter, "blocked"],
    [DEMO.runner, "working"],
    [DEMO.reviewer, "idle"],
    [DEMO.docs, "idle"],
  ])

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

  const TURN: Turn.Info = {
    executionId: 1,
    allocatedAt: now - 9 * MINUTE,
    endedAt: now - 6 * MINUTE,
    outcome: "completed",
    failure: null,
    summary: "The live state now survives a reconnect.",
    changes: { fileCount: 2, additions: 4, deletions: 1 },
  }

  const TURN_DIFF: readonly Vcs.FileDiff[] = [
    {
      file: "packages/app-api/src/live.ts",
      status: "modified",
      additions: 2,
      deletions: 1,
      patch:
        '@@ -84,3 +84,4 @@\n   private async reconnect() {\n-    this.state = empty\n+    this.note = "Reconnecting"\n+    await this.replay()\n   }\n',
    },
    {
      file: "packages/app-api/test/reconnect.test.ts",
      status: "added",
      additions: 2,
      deletions: 0,
      patch:
        '@@ -0,0 +1,2 @@\n+import { LiveStore } from "@vibest/app-api/live"\n+import { expect, it } from "vitest"\n',
    },
  ]

  const runnerSteps = [
    "Read the live store and the reconnect loop",
    "Wrote a failing test for a dropped stream",
    "Replayed the inventory after reconnect",
    "Kept the cached state with a stale note",
    "Ran the web and phone tests",
  ]

  const full = new Map<string, Part>()

  const remember = (part: Part): Part => {
    if (part.type === "reasoning") full.set(part.providerMetadata.vibest.ref, part)

    if (part.type === "dynamic-tool") full.set(part.callProviderMetadata.vibest.ref, part)

    return summary(part)
  }

  const transcripts = new Map<string, Message[]>([
    [
      DEMO.runner,
      [
        message(1, "user", [text("Make the live state survive a reconnect, then run the tests.")]),
        ...runnerSteps.map((step, i) =>
          message(i + 2, "assistant", [
            remember(reasoning(`r${i}`, `Next: ${step.toLowerCase()}.`)),
            remember(
              tool(
                `t${i}`,
                "bash",
                i === 4 ? "pnpm check" : "rg LiveStore packages",
                i === 4 ? "Tasks: 214 successful" : "packages/app-api/src/live.ts",
              ),
            ),
            text(step),
          ]),
        ),
      ],
    ],
    [
      DEMO.specWriter,
      [
        message(1, "user", [text("Write the web UI spec for I-2.")]),
        message(2, "assistant", [text("The spec is in artifacts/web-ui.md. I asked you to approve it.")]),
      ],
    ],
    [DEMO.reviewer, [message(1, "assistant", [text("Approved with two nits: rename a hook, drop a comment.")])]],
    [DEMO.docs, [message(1, "assistant", [text("The install page is live.")])]],
  ])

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

  const say = (sessionId: string, role: "user" | "assistant", parts: readonly Part[]) => {
    const list = transcripts.get(sessionId) ?? []

    list.push(message(list.length + 1, role, parts))
    transcripts.set(sessionId, list)
    push({ type: "session.transcript.changed", data: { sessionId } })
  }

  const answer = (sessionId: string, prompt: string) => {
    setNeeds(sessionId, null)
    setStatus(sessionId, "working")
    setTimeout(() => {
      say(sessionId, "assistant", [
        remember(tool(`t${Date.now()}`, "bash", "pnpm check", "Tasks: 214 successful")),
        text(`Done: ${prompt}`),
      ])
      setStatus(sessionId, "idle")
      setNeeds(sessionId, "look")
    }, 1500)
  }

  const page = <T>(data: readonly T[]) => ({ data, cursor: {} })

  const transcriptPage = (sessionId: string, query: URLSearchParams) => {
    const list = transcripts.get(sessionId) ?? []
    const before = query.get("before")
    const after = query.get("after")

    if (after !== null)
      return {
        messages: list.slice(Number(after)),
        turns: [],
        cursor: { before: null, after: String(list.length) },
        replaced: false,
      }

    const end = before === null ? list.length : Number(before)
    const start = Math.max(0, end - PAGE)

    return {
      messages: list.slice(start, end),
      turns: [],
      cursor: { before: start > 0 ? String(start) : null, after: String(list.length) },
      replaced: false,
    }
  }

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
        return [200, page([project(DEMO.vibest, "/work/vibest"), project(DEMO.website, "/work/website")])]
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
      case "POST session/:id/send":
        say(key!, "user", [text(body.text ?? "")])
        answer(key!, body.text ?? "")

        return [200, { sessionId: key!, environmentId: DEMO_MACHINE }]
      case "POST session/:id/mark-seen":
        setNeeds(key!, null)

        return [200, { sessionId: key!, environmentId: DEMO_MACHINE }]
      case "GET harness":
        return [200, page([])]
      case "GET harness/:id/model":
        return [200, page(MODELS)]
      case "GET server/:id":
        return [200, { version: "demo" }]
      case "GET attention":
        return [200, page(asks.filter((a) => a.projectId === projectHeader))]
      case "POST attention/:id": {
        const ask = asks.find((a) => a.attentionId === body.attentionId)

        if (ask === undefined) return [404, { message: "no such request" }]
        ask.resolvedAt = Date.now()

        if (body.message !== undefined && ask.sessionId !== null) {
          say(ask.sessionId, "user", [text(body.message)])
          answer(ask.sessionId, body.message)
        } else if (ask.sessionId !== null) {
          setStatus(ask.sessionId, "idle")
          setNeeds(ask.sessionId, null)
        }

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

  const chats = new Map<string, Chat.Info>()

  const control = (sessionId: string, given: Chat.Control): Chat.Asked => {
    const asked: Chat.Asked = { controlId: `ctl_${Date.now()}`, control: given, status: "done", text: null }
    const chat = { ...(chats.get(sessionId) ?? CHAT), controls: [asked] }

    switch (given.type) {
      case "model":
        chats.set(sessionId, { ...chat, model: given })
        break
      case "effort":
        chats.set(sessionId, { ...chat, effort: given.effort })
        break
      case "command":
        chats.set(sessionId, chat)
        answer(sessionId, `/${given.name}`)
    }

    push({ type: "session.chat.changed", data: { sessionId } })

    return asked
  }

  const experimentalRoute = (path: string, query: URLSearchParams): readonly [number, object] | null => {
    if (/^\/api\/experimental\/attention\/[^/]+\/ui$/.test(path))
      return [200, { type: "a2ui", messages: ASK_UI_MESSAGES }]

    const turns = /^\/api\/experimental\/session\/([^/]+)\/execution(\/1\/diff)?$/.exec(path)

    if (turns !== null)
      return [200, page<object>(turns[1] !== DEMO.runner ? [] : turns[2] === undefined ? [TURN] : TURN_DIFF)]

    if (/^\/api\/experimental\/session\/[^/]+\/(queue|request)$/.test(path)) return [200, { data: [], cursor: {} }]

    const chatting = CHAT_PATH.exec(path)

    if (chatting !== null) return [200, chats.get(chatting[1]!) ?? CHAT]

    const match = /^\/api\/experimental\/session\/([^/]+)\/transcript$/.exec(path)

    if (match === null) return null

    const part = query.get("part")

    if (part !== null) return [200, { part: full.get(part) ?? {} }]

    return [200, transcriptPage(match[1]!, query)]
  }

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url, "http://demo")
      const query = new URLSearchParams(UrlParams.toString(request.urlParams))

      const sent = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : "{}"
      const chatting = CHAT_PATH.exec(url.pathname)

      const [status, json]: readonly [number, object] =
        chatting !== null && request.method === "POST"
          ? [200, control(chatting[1]!, decodeControl(sent))]
          : (experimentalRoute(url.pathname, query) ??
            route(request.method, url.pathname, request.headers[PROJECT_HEADER], decodeBody(sent)))

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }),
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
