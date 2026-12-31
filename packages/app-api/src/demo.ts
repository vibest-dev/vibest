import { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import { Issue } from "@vibest/schema/issue"
import { type AgentStatus, NoRuntime, type Session } from "@vibest/schema/session"
import { applyLists, emptyState } from "@vibest/state/watch-state"
import { Effect, Layer, Predicate, Queue, Schema, Stream } from "effect"
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http"

import { type AppServices, clientLayer, type Heard, LiveEvents, RemoteTarget, SignedOut } from "./api.ts"
import { type Answered, demoChat, type DemoEvent, GivenFiles } from "./demo-chat.ts"
import {
  DEMO,
  DEMO_ASLEEP,
  DEMO_BRANCHES,
  DEMO_COMPUTERS,
  DEMO_MACHINE,
  DEMO_PLACES,
  DEMO_ROLES,
  demoAsks,
  demoAskUi,
  demoAutomations,
  demoHarnesses,
  demoIssues,
  demoOn,
  demoProjects,
  SHOP,
} from "./demo-data.ts"
import { storyOf, tellStories } from "./demo-stories.ts"
import { demoId, demoSession, type Part, type Story, storyteller } from "./demo-story.ts"
import { demoWork } from "./demo-work.ts"
import type { FleetLink, LastSeen } from "./fleet.ts"
import { CONNECTING } from "./live.ts"

export { DEMO, DEMO_COMPUTERS, DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER, DEMO_URL } from "./demo-data.ts"

const decodeEvent = Schema.decodeUnknownSync(EventStream.Item)

const Body = Schema.Struct({
  status: Schema.optionalKey(Issue.Status),
  addSessions: Schema.optionalKey(
    Schema.Array(Schema.Struct({ environmentId: Schema.String, sessionId: Schema.String })),
  ),
  attentionId: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  files: Schema.optionalKey(GivenFiles),
  harness: Schema.optionalKey(Schema.String),
  agent: Schema.optionalKey(Schema.String),
  provider: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  runtime: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  token: Schema.optionalKey(Schema.String),
  publicKey: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
})

type Body = typeof Body.Type

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Body))

const WRITES = /^session\.(text|reasoning)\./

const reaches = (item: EventStream.Item, session: Heard | undefined): boolean =>
  session === undefined
    ? !WRITES.test(item.type)
    : EventStream.sessionOf(item) === session.sessionId &&
      (session.everything === true || item.type === "session.message.updated")

const NO_RUNTIME = Schema.encodeSync(NoRuntime)(new NoRuntime({ message: "no terminal runtime was chosen" }))

const LAST_SEEN_AGO = 3 * 60 * 60_000

const firstWords = (task: string): string => {
  const [line = ""] = task.split("\n")

  return line.length > 40 ? line.slice(0, 41).replace(/\s+\S*$/, "") : line
}

export const makeDemo = () => {
  const now = Date.now()
  const issues = demoIssues(now)
  const asks = demoAsks(now)
  const automations = demoAutomations(now)
  const full = new Map<string, Part>()
  const tell = storyteller(full)

  const stories: Story[] = [...demoWork(tell, now), ...tellStories(tell, SHOP, now)]

  const statuses = new Map<string, AgentStatus>(stories.map(({ info, status }) => [info.sessionId, status]))
  const infoOf = (sessionId: string) => stories.find(({ info }) => info.sessionId === sessionId)?.info

  const infosOn = (environmentId: string) =>
    stories.flatMap(({ info }) => (info.environmentId === environmentId ? [{ ...info }] : []))

  const subscribers = new Map<
    Queue.Queue<EventStream.Item>,
    { readonly computerId: string; readonly session: Heard | undefined }
  >()

  let eventCount = 1
  let addedDevices = 0

  const itemOf = (environmentId: string, event: DemoEvent) => {
    eventCount += 1

    return decodeEvent({ eventId: demoId("evt", eventCount), createdAt: Date.now(), environmentId, ...event })
  }

  const push = (environmentId: string, event: DemoEvent) => {
    const item = itemOf(environmentId, event)

    for (const [queue, { computerId, session }] of subscribers)
      if (computerId === environmentId && reaches(item, session)) Queue.offerUnsafe(queue, item)
  }

  const machineOf = (sessionId: string): string => infoOf(sessionId)?.environmentId ?? DEMO_MACHINE

  const statusOf = (sessionId: string): typeof Session.Status.Encoded => {
    const branch = DEMO_BRANCHES.get(sessionId)

    return {
      environmentId: machineOf(sessionId),
      sessionId,
      status: statuses.get(sessionId) ?? "idle",
      git:
        branch === undefined
          ? null
          : { type: "known", branch, pushed: true, saved: sessionId !== DEMO.chats.long, why: "" },
    }
  }

  const setNeeds = (sessionId: string, needs: Session.Needs | null) => {
    const found = infoOf(sessionId)

    if (found === undefined) return

    found.needs = needs

    if (found.state === "stopped") found.state = "running"
    found.activeAt = Date.now()
    push(found.environmentId, { type: "session.updated", data: { session: { ...found } } })
  }

  const setStatus = (sessionId: string, status: AgentStatus) => {
    statuses.set(sessionId, status)
    push(machineOf(sessionId), { type: "session.status", data: { status: statusOf(sessionId) } })
  }

  const chat = demoChat({
    stories,
    full,
    tell,
    statusOf: (sessionId) => statuses.get(sessionId) ?? "idle",
    setStatus,
    setNeeds,
    push: (sessionId, event) => push(machineOf(sessionId), event),
  })

  const launch = (projectId: string | undefined, body: Body): Answered => {
    const place = DEMO_PLACES.find((each) => each.projectId === projectId)

    if (place === undefined) return [404, { message: "no such project" }]

    if (body.runtime === undefined) return [503, NO_RUNTIME]

    const sessionId = demoId("ses", 100 + stories.length)
    const prompt = body.prompt ?? ""

    const story = storyOf(
      demoSession(sessionId, place, body.title ?? firstWords(prompt), {
        harness: body.harness ?? "claude",
        agent: body.agent ?? "general",
        ...(body.model !== undefined && { provider: body.provider ?? null, model: body.model }),
      }),
      "idle",
      { usage: null },
    )

    const started = story.info

    stories.push(story)
    statuses.set(sessionId, "idle")
    push(place.environmentId, { type: "session.updated", data: { session: { ...started } } })

    chat.deliver(sessionId, prompt, body.files)

    return [
      200,
      {
        sessionId,
        projectId: place.projectId,
        runtime: started.runtime,
        terminal: { runtime: started.runtime, terminalId: sessionId },
        location: place.directory,
        attach: null,
      },
    ]
  }

  const page = <T>(data: readonly T[]) => ({ data, cursor: {} })

  const route = (
    method: string,
    path: string,
    environmentId: string,
    projectId: string | undefined,
    body: Body,
  ): Answered => {
    const [, , resource, key, action] = path.split("/")

    switch (`${method} ${resource}${key === undefined ? "" : "/:id"}${action === undefined ? "" : `/${action}`}`) {
      case "GET environment":
        return [200, { environmentId, guests: [], ...page([]) }]
      case "POST device": {
        addedDevices += 1

        return [
          200,
          {
            deviceId: `00000000-0000-4000-8000-${String(100 + addedDevices).padStart(12, "0")}`,
            environmentId,
            name: DEMO_COMPUTERS.find((each) => each.id === environmentId)?.name ?? "Demo",
          },
        ]
      }

      case "DELETE device/:id":
      case "PUT device/:id/push":
      case "DELETE device/:id/push":
        return [
          200,
          {
            deviceId: key!,
            name: DEMO_COMPUTERS.find((each) => each.id === environmentId)?.name ?? "Demo",
          },
        ]
      case "GET project":
        return [200, page(demoProjects(environmentId))]
      case "GET session":
        return [200, { ...page(infosOn(environmentId)), environments: [] }]
      case "GET session/:id": {
        if (key === "status") {
          return [
            200,
            Object.fromEntries(infosOn(environmentId).map(({ sessionId }) => [sessionId, statusOf(sessionId)])),
          ]
        }

        const info = infoOf(key!)

        return info === undefined ? [404, { message: "no such session" }] : [200, { session: info, reply: null }]
      }

      case "POST session/:id":
        return launch(projectId, body)
      case "POST session/:id/mark-seen": {
        const found = infoOf(key!)

        if (found !== undefined) {
          found.needs = null
          push(found.environmentId, { type: "session.updated", data: { session: { ...found } } })
        }

        return [200, { sessionId: key!, environmentId }]
      }

      case "GET harness":
        return [200, page(demoHarnesses(environmentId))]
      case "GET agent":
        return [200, { ...page(DEMO_ROLES), invalid: [] }]
      case "GET server/:id":
        return [200, { version: "demo" }]
      case "GET attention":
        return [200, page(demoOn(asks, environmentId).filter((ask) => ask.resolvedAt === null))]
      case "POST attention/:id": {
        const ask = asks.find((each) => each.attentionId === body.attentionId)

        if (ask === undefined) return [404, { message: "no such request" }]

        ask.resolvedAt = Date.now()
        push(environmentId, { type: "attention.updated", data: { attention: { ...ask } } })

        if (ask.sessionId !== null) {
          if (body.message === undefined) setNeeds(ask.sessionId, null)
          else chat.deliver(ask.sessionId, body.message)
        }

        return [200, page([ask])]
      }

      case "GET issue":
        return [200, page(issues.filter((issue) => issue.projectId === projectId))]
      case "GET issue/:id": {
        const issue = issues.find((each) => each.issueId === key)

        return issue === undefined
          ? [404, { message: "no such issue" }]
          : [
              200,
              {
                issue,
                sessions: stories.flatMap(({ info }) =>
                  issue.sessions.some((ref) => ref.sessionId === info.sessionId) ? [info] : [],
                ),
              },
            ]
      }

      case "PATCH issue/:id": {
        const issue = issues.find((each) => each.issueId === key)

        if (issue === undefined) return [404, { message: "no such issue" }]

        issue.status = body.status ?? issue.status
        issue.sessions = [...issue.sessions, ...(body.addSessions ?? [])]
        issue.updatedAt = Date.now()

        return [200, issue]
      }

      case "GET automation":
        return [200, page(demoOn(automations, environmentId))]
      case "POST automation/:id/pause":
      case "POST automation/:id/resume":
      case "POST automation/:id/run-now": {
        const automation = automations.find((each) => each.automationId === key)

        if (automation === undefined) return [404, { message: "no such automation" }]

        if (action === "pause") automation.status = "paused"

        if (action === "resume") automation.status = "active"

        if (action === "run-now")
          Object.assign(automation, {
            runCount: automation.runCount + 1,
            lastRunAt: Date.now(),
            lastOutcome: "fired",
          })

        if (action === "run-now" && automation.actor.type === "session") setNeeds(automation.actor.sessionId, "answer")

        return [200, automation]
      }

      case "DELETE automation/:id": {
        const at = automations.findIndex((each) => each.automationId === key)

        if (at === -1) return [404, { message: "no such automation" }]

        const [removed] = automations.splice(at, 1)

        push(environmentId, {
          type: "automation.removed",
          data: { automationId: removed!.automationId, projectId: removed!.projectId },
        })

        return [204, {}]
      }

      default:
        return [404, { message: `the demo has no answer for ${method} ${path}` }]
    }
  }

  const uiOf = (path: string): Answered | null => {
    const [, attentionId] = /^\/api\/experimental\/attention\/([^/]+)\/ui$/.exec(path) ?? []

    return attentionId === undefined ? null : [200, { type: "a2ui", messages: demoAskUi(attentionId) }]
  }

  const httpOf = (computerId: string) =>
    HttpClient.make((request) =>
      Effect.sync(() => {
        const url = new URL(request.url, "http://demo")
        const query = new URLSearchParams(UrlParams.toString(request.urlParams))
        const environmentId = request.headers[ENVIRONMENT_ID_HEADER] ?? computerId

        const body = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : "{}"

        const [status, json] = DEMO_ASLEEP.has(environmentId)
          ? [502, { message: "asleep" }]
          : (uiOf(url.pathname) ??
            chat.route(request.method, url.pathname, query, body) ??
            route(request.method, url.pathname, environmentId, request.headers[PROJECT_HEADER], decodeBody(body)))

        if (status === 204) return HttpClientResponse.fromWeb(request, new Response(null, { status }))

        const [content, type] =
          json instanceof Uint8Array
            ? [new Uint8Array(json), "application/octet-stream"]
            : [JSON.stringify(json), "application/json"]

        return HttpClientResponse.fromWeb(request, new Response(content, { status, headers: { "content-type": type } }))
      }),
    )

  const eventsOf = (computerId: string, session: Heard | undefined) =>
    Stream.unwrap(
      Effect.map(Queue.unbounded<EventStream.Item>(), (queue) => {
        const written = session?.everything ? chat.written(session.sessionId) : []

        subscribers.set(queue, { computerId, session })

        for (const event of [{ type: "server.connected" as const, data: { stream: "demo" } }, ...written])
          Queue.offerUnsafe(queue, itemOf(computerId, event))

        return Stream.fromQueue(queue).pipe(Stream.ensuring(Effect.sync(() => subscribers.delete(queue))))
      }),
    )

  const layerOf =
    (computerId: string) =>
    (signedOut: SignedOut["Service"]): Layer.Layer<AppServices> =>
      Layer.merge(
        clientLayer.pipe(
          Layer.provide([
            Layer.succeed(HttpClient.HttpClient, httpOf(computerId)),
            Layer.succeed(SignedOut, signedOut),
            Layer.succeed(RemoteTarget, { url: "http://demo" }),
          ]),
        ),
        Layer.succeed(LiveEvents, {
          subscribe: (session) =>
            DEMO_ASLEEP.has(computerId) ? Stream.fail(new Error("timed out")) : eventsOf(computerId, session),
        }),
      )

  const links: readonly FleetLink[] = DEMO_COMPUTERS.map((computer) => ({ computer, layer: layerOf(computer.id) }))

  const lastSeen: LastSeen = Object.fromEntries(
    [...DEMO_ASLEEP].map((environmentId) => [
      environmentId,
      {
        at: now - LAST_SEEN_AGO,
        state: applyLists(
          { ...emptyState(CONNECTING), localEnvironmentId: environmentId, localKind: "laptop" },
          environmentId,
          {
            projects: demoProjects(environmentId),
            sessions: infosOn(environmentId),
            statuses: [],
            harnesses: demoHarnesses(environmentId),
          },
          now - LAST_SEEN_AGO,
        ),
      },
    ]),
  )

  return { links, lastSeen, layer: layerOf(DEMO_MACHINE), push }
}
