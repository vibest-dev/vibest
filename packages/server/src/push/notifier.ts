import { AttentionStore } from "@vibest/core/attention/store"
import { Bus, SessionChanged } from "@vibest/core/bus"
import { archived, executionStateOf, exitedAt, type SessionRow } from "@vibest/core/database/rows"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { PushSeal, type PushPayload } from "@vibest/core/push/seal"
import * as Reactor from "@vibest/core/reactor"
import type { DeviceRow } from "@vibest/core/remote/store"
import { SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import { askedLine, WAITS_FOR_ANSWER } from "@vibest/schema/asked"
import type { Attention } from "@vibest/schema/attention"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { Form } from "@vibest/schema/form"
import { Permission } from "@vibest/schema/permission"
import { ProcessEvent } from "@vibest/schema/process-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Duration, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

import { Guests } from "../environment/guests.ts"

export * as PushNotifier from "./notifier.ts"

export const PUSH_RELAY_URL = "https://push.vibest.dev/apns"
export const PUSH_WAIT = Duration.minutes(1)

const WAIT_MS = Duration.toMillis(PUSH_WAIT)
const REQUEST_TIMEOUT = Duration.seconds(10)
const RETRY_DELAYS: ReadonlyArray<Duration.Duration> = [Duration.seconds(1), Duration.seconds(2)]
const TIMER_KEY = "push:flush"

type PushDevice = DeviceRow & {
  readonly pushToken: string
  readonly pushPublicKey: string
}

const hasPush = (device: DeviceRow): device is PushDevice => device.pushToken !== null && device.pushPublicKey !== null

type PendingEntry =
  | { readonly kind: "attention"; readonly attentionId: Attention.ID; readonly openedAt: number }
  | { readonly kind: "request"; readonly sessionId: Session.Id; readonly requestId: string; readonly openedAt: number }
  | { readonly kind: "blocked"; readonly sessionId: Session.Id; readonly openedAt: number }

type ReadyItem =
  | {
      readonly kind: "attention"
      readonly key: string
      readonly projectId: Attention.Info["projectId"]
      readonly attentionId: Attention.ID
      readonly sessionTitle?: string | undefined
      readonly projectName?: string | undefined
      readonly body: string
    }
  | {
      readonly kind: "session"
      readonly key: string
      readonly projectId: SessionRow["projectId"]
      readonly sessionId: Session.Id
      readonly sessionTitle: string
      readonly projectName?: string | undefined
      readonly body: string
    }

const isTerminalBlocked = (session: SessionRow | undefined, hasRequest: boolean): boolean =>
  session !== undefined &&
  !archived(session) &&
  exitedAt(session) === null &&
  !hasRequest &&
  session.status === "blocked" &&
  executionStateOf(session) !== "failed"

const projectNameOf = (directory: string | undefined): string | undefined => {
  if (directory === undefined || directory === "") return undefined

  const name = directory
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1)

  return name === undefined || name === "" ? undefined : name
}

const sessionTitleOf = (session: SessionRow): string =>
  session.title === "" || session.title === session.id ? "Untitled session" : session.title

const attentionKey = (attentionId: string) => `attention:${attentionId}`
const requestKey = (requestId: string) => `request:${requestId}`
const blockedKey = (sessionId: string) => `blocked:${sessionId}`

const payloadOf = (environmentId: Identity.Interface["id"], items: ReadonlyArray<ReadyItem>): PushPayload => {
  if (items.length === 1) {
    const [only] = items

    if (only!.kind === "attention") {
      return only!.sessionTitle !== undefined
        ? {
            title: only!.sessionTitle,
            ...(only!.projectName !== undefined && { subtitle: only!.projectName }),
            body: only!.body,
            environmentId,
            projectId: only!.projectId,
            attentionId: only!.attentionId,
          }
        : {
            title: only!.projectName ?? "Vibest",
            body: only!.body,
            environmentId,
            projectId: only!.projectId,
            attentionId: only!.attentionId,
          }
    }

    return {
      title: only!.sessionTitle,
      ...(only!.projectName !== undefined && { subtitle: only!.projectName }),
      body: only!.body,
      environmentId,
      projectId: only!.projectId,
      sessionId: only!.sessionId,
    }
  }

  const projects = new Set(items.flatMap((item) => (item.projectName === undefined ? [] : [item.projectName])))
  const subtitle = projects.size === 1 ? [...projects][0] : undefined
  const body = items.map((item) => Text.firstLine(item.body.trim())).join("\n")

  return {
    title: `${items.length} questions are waiting`,
    ...(subtitle !== undefined && { subtitle }),
    body,
    environmentId,
  }
}

export const make = Effect.gen(function* () {
  const self = yield* Identity.Service
  const guests = yield* Guests.Service
  const attentionStore = yield* AttentionStore.Service
  const sessionStore = yield* SessionStore.Service
  const sessionRequests = yield* SessionRequests.Service
  const projectStore = yield* ProjectStore.Service
  const pushSeal = yield* PushSeal.Service
  const http = yield* HttpClient.HttpClient
  const reactor = yield* Reactor.make
  const lock = Semaphore.makeUnsafe(1)

  const pending = new Map<string, PendingEntry>()
  const rung = new Set<string>()
  let lastRangAt: number | undefined
  let armedDueAt: number | undefined

  const pushTargets = Effect.map(guests.phones, (devices) => devices.filter(hasPush))
  let hasRegisteredPhone = (yield* pushTargets).length > 0

  const cancelTimer = Effect.gen(function* () {
    if (armedDueAt === undefined) return
    armedDueAt = undefined
    yield* reactor.cancel(TIMER_KEY)
  })

  const earliestDue = () => {
    let earliest = Number.POSITIVE_INFINITY

    for (const entry of pending.values()) if (entry.openedAt < earliest) earliest = entry.openedAt

    return lastRangAt === undefined ? earliest + WAIT_MS : Math.max(earliest + WAIT_MS, lastRangAt + WAIT_MS)
  }

  const reschedule: Effect.Effect<void> = Effect.gen(function* () {
    if (pending.size === 0) return yield* cancelTimer
    const dueAt = earliestDue()

    if (armedDueAt === dueAt) return
    armedDueAt = dueAt
    const now = yield* Clock.currentTimeMillis
    yield* reactor.arm(TIMER_KEY, Duration.millis(Math.max(0, dueAt - now)), flush())
  })

  const postOnce = (device: PushDevice, sealed: string) =>
    HttpClientRequest.post(PUSH_RELAY_URL).pipe(
      HttpClientRequest.bodyJsonUnsafe({ token: device.pushToken, sealed }),
      http.execute,
      Effect.flatMap((response) => Effect.as(response.text.pipe(Effect.ignore), response.status)),
      Effect.timeout(REQUEST_TIMEOUT),
    )

  const sendToDevice = (device: PushDevice, payload: PushPayload) =>
    Effect.gen(function* () {
      const sealed = yield* pushSeal.sealPush(payload, device.pushPublicKey).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("failed to seal push notification", {
            "device.id": device.id,
            cause: error.message,
          }),
        ),
        Effect.option,
      )

      if (Option.isNone(sealed)) return

      for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
        const result = yield* postOnce(device, sealed.value).pipe(
          Effect.map((status) => ({ ok: true as const, status })),
          Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
        )

        if (result.ok) {
          if (result.status >= 200 && result.status < 300) return

          if (result.status === 410) {
            yield* guests.removePush(device.id).pipe(Effect.catchTag("DeviceNotFound", () => Effect.void))
            yield* Effect.logWarning("removed gone push registration", {
              "device.id": device.id,
              status: result.status,
            })

            return
          }

          if (result.status >= 400 && result.status < 500 && result.status !== 429) {
            yield* Effect.logWarning("push relay rejected notification", {
              "device.id": device.id,
              status: result.status,
            })

            return
          }

          if (attempt === RETRY_DELAYS.length) {
            yield* Effect.logWarning("push notification delivery failed after retries", {
              "device.id": device.id,
              status: result.status,
            })

            return
          }
        } else if (attempt === RETRY_DELAYS.length) {
          yield* Effect.logWarning("push notification delivery failed after retries", {
            "device.id": device.id,
            cause: String(result.error),
          })

          return
        }

        yield* Effect.sleep(RETRY_DELAYS[attempt]!)
      }
    })

  const collectReady: Effect.Effect<PushPayload | undefined> = Effect.gen(function* () {
    const openAttention = new Map(
      (yield* attentionStore.list(undefined, false)).map((item) => [item.attentionId, item] as const),
    )

    const openRequests = yield* sessionRequests.open
    const requestsById = new Map(openRequests.map((item) => [item.requestId, item] as const))
    const sessionsWithRequests = new Set(openRequests.map((item) => item.sessionId))

    const neededSessionIds = [
      ...new Set(
        [...pending.values()].flatMap((entry) => {
          if (entry.kind === "attention") {
            const sessionId = openAttention.get(entry.attentionId)?.sessionId

            return sessionId === null || sessionId === undefined ? [] : [sessionId]
          }

          return [entry.sessionId]
        }),
      ),
    ]

    const sessionsById = new Map(
      (neededSessionIds.length === 0
        ? []
        : yield* sessionStore.listSessions({ ids: neededSessionIds, stopped: true })
      ).map((row) => [row.id, row] as const),
    )

    const projectNames = new Map<string, string | undefined>()

    const loadProjectName = (projectId: string) =>
      projectNames.has(projectId)
        ? Effect.succeed(projectNames.get(projectId))
        : Effect.map(projectStore.projectDirectory(projectId), projectNameOf).pipe(
            Effect.tap((name) => Effect.sync(() => void projectNames.set(projectId, name))),
          )

    const activeEntries: Array<readonly [string, PendingEntry]> = []

    for (const [key, entry] of pending.entries()) {
      if (entry.kind === "attention") {
        if (openAttention.has(entry.attentionId)) activeEntries.push([key, entry])
        else pending.delete(key)
      } else if (entry.kind === "request") {
        const request = requestsById.get(entry.requestId)
        const session = request === undefined ? undefined : sessionsById.get(request.sessionId)

        if (request !== undefined && session !== undefined && !archived(session)) activeEntries.push([key, entry])
        else pending.delete(key)
      } else {
        const session = sessionsById.get(entry.sessionId)

        if (isTerminalBlocked(session, sessionsWithRequests.has(entry.sessionId))) activeEntries.push([key, entry])
        else pending.delete(key)
      }
    }

    if (activeEntries.length === 0) return undefined

    const now = yield* Clock.currentTimeMillis
    const dueAt = earliestDue()

    if (now < dueAt) {
      yield* reschedule

      return undefined
    }

    const requestSessionIds = [
      ...new Set(activeEntries.flatMap(([, entry]) => (entry.kind === "request" ? [entry.sessionId] : []))),
    ]

    const briefs =
      requestSessionIds.length === 0
        ? new Map<string, { readonly directory: string }>()
        : yield* sessionStore.sessionBriefs(requestSessionIds)

    const items: Array<ReadyItem> = []

    for (const [key, entry] of activeEntries.sort(
      ([keyA, a], [keyB, b]) => a.openedAt - b.openedAt || keyA.localeCompare(keyB),
    )) {
      if (entry.kind === "attention") {
        const attention = openAttention.get(entry.attentionId)!
        const session = attention.sessionId === null ? undefined : sessionsById.get(attention.sessionId)
        const projectName = yield* loadProjectName(attention.projectId)

        items.push({
          kind: "attention",
          key,
          projectId: attention.projectId,
          attentionId: attention.attentionId,
          ...(session !== undefined && { sessionTitle: sessionTitleOf(session) }),
          ...(projectName !== undefined && { projectName }),
          body: attention.summary,
        })
      } else {
        const session = sessionsById.get(entry.sessionId)!
        const projectName = yield* loadProjectName(session.projectId)

        const body =
          entry.kind === "request"
            ? askedLine(requestsById.get(entry.requestId)!.request, briefs.get(session.id)?.directory ?? "")
            : WAITS_FOR_ANSWER

        items.push({
          kind: "session",
          key,
          projectId: session.projectId,
          sessionId: session.id,
          sessionTitle: sessionTitleOf(session),
          ...(projectName !== undefined && { projectName }),
          body,
        })
      }
    }

    for (const item of items) {
      pending.delete(item.key)
      rung.add(item.key)
    }

    lastRangAt = now

    return payloadOf(self.id, items)
  })

  const flush: () => Effect.Effect<void> = Effect.fn("PushNotifier.flush")(function* () {
    const batch = yield* lock.withPermit(
      Effect.gen(function* () {
        armedDueAt = undefined
        const targets = yield* pushTargets

        if (targets.length === 0) {
          hasRegisteredPhone = false
          pending.clear()
          rung.clear()

          return undefined
        }

        const payload = yield* collectReady

        return payload === undefined ? undefined : { targets, payload }
      }),
    )

    if (batch === undefined) return

    yield* Effect.forEach(batch.targets, (device) => sendToDevice(device, batch.payload), {
      concurrency: 4,
      discard: true,
    })
  })

  const trackOpen = (key: string, entry: PendingEntry) => {
    if (!hasRegisteredPhone) return Effect.void

    return lock.withPermit(
      Effect.gen(function* () {
        if (!hasRegisteredPhone || pending.has(key) || rung.has(key)) return
        const now = yield* Clock.currentTimeMillis
        pending.set(key, { ...entry, openedAt: Math.min(entry.openedAt, now) })

        if (entry.kind === "request") pending.delete(blockedKey(entry.sessionId))
        yield* reschedule
      }),
    )
  }

  const trackClosed = (key: string) => {
    if (!hasRegisteredPhone) return Effect.void

    return lock.withPermit(
      Effect.gen(function* () {
        const removed = pending.delete(key)
        rung.delete(key)

        if (removed) yield* reschedule
      }),
    )
  }

  const onSessionChanged = (sessionId: string, created: number) => {
    if (!hasRegisteredPhone || !Schema.is(Session.Id)(sessionId)) return Effect.void

    return lock.withPermit(
      Effect.gen(function* () {
        if (!hasRegisteredPhone) return
        const key = blockedKey(sessionId)
        const session = yield* sessionStore.getSession(sessionId)
        const openRequests = yield* sessionRequests.open
        const hasRequest = openRequests.some((item) => item.sessionId === sessionId)
        const blocked = isTerminalBlocked(session, hasRequest)

        if (!blocked) {
          const removed = pending.delete(key)
          rung.delete(key)

          if (removed) yield* reschedule

          return
        }

        if (pending.has(key) || rung.has(key)) return
        const now = yield* Clock.currentTimeMillis
        pending.set(key, { kind: "blocked", sessionId, openedAt: Math.min(created, now) })
        yield* reschedule
      }),
    )
  }

  const onDeviceChanged = lock.withPermit(
    Effect.gen(function* () {
      hasRegisteredPhone = (yield* pushTargets).length > 0

      if (hasRegisteredPhone) return
      pending.clear()
      rung.clear()
      yield* cancelTimer
    }),
  )

  yield* reactor.on([ProjectEvent.AttentionOpened], (event) =>
    trackOpen(attentionKey(event.data.attentionId), {
      kind: "attention",
      attentionId: event.data.attentionId,
      openedAt: event.created,
    }),
  )

  yield* reactor.on([ProjectEvent.AttentionResolved], (event) => trackClosed(attentionKey(event.data.attentionId)))

  yield* reactor.on([Permission.Event.Asked], (event) =>
    trackOpen(requestKey(event.data.permission.id), {
      kind: "request",
      sessionId: event.data.sessionId,
      requestId: event.data.permission.id,
      openedAt: event.created,
    }),
  )

  yield* reactor.on([Permission.Event.Replied], (event) => trackClosed(requestKey(event.data.requestId)))

  yield* reactor.on([Form.Event.Created], (event) =>
    trackOpen(requestKey(event.data.form.id), {
      kind: "request",
      sessionId: event.data.sessionId,
      requestId: event.data.form.id,
      openedAt: event.created,
    }),
  )

  yield* reactor.on([Form.Event.Replied, Form.Event.Cancelled], (event) => trackClosed(requestKey(event.data.formId)))

  yield* reactor.on([SessionChanged], (event) => onSessionChanged(event.data.sessionId, event.created))

  yield* reactor.on([SessionEvent.ExecutionFailed], (event) => onSessionChanged(event.data.sessionId, event.created))

  yield* reactor.on([SessionEvent.Archived, ProcessEvent.Ended], (event) =>
    trackClosed(blockedKey(event.data.sessionId)),
  )

  yield* reactor.on(
    [EnvironmentEvent.DevicePushSet, EnvironmentEvent.DevicePushRemoved, EnvironmentEvent.DeviceRemoved],
    () => onDeviceChanged,
  )
})

export const layer = Layer.effectDiscard(make)

export const node = LayerNode.make({
  name: "@vibest/server/PushNotifier",
  layer,
  deps: [
    Bus.node,
    Identity.node,
    Guests.node,
    AttentionStore.node,
    SessionStore.node,
    SessionRequests.node,
    ProjectStore.node,
    PushSeal.node,
    PlatformNode.httpClient,
  ],
})
