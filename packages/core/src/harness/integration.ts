import { type SessionId, sessionLabel } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { ProcessEvent } from "@vibest/schema/process-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Option, Path, Stream } from "effect"

import * as Guard from "../agent/guard.ts"
import { Bus } from "../bus.ts"
import { GOES_ON, goesOnAt, limitFailure, limitText, terminalOf } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { InboxStore } from "../inbox/store.ts"
import { Plugins } from "../plugin.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import * as Reactor from "../reactor.ts"
import { alive, Runtimes } from "../runtime/registry.ts"
import { Delivery } from "../session/delivery.ts"
import { Reconcile } from "../session/reconcile.ts"
import { jsonObject, promptOf, executionEndOf, requestOf, type ObservedEnd } from "../session/replies.ts"
import { SessionRequests } from "../session/requests.ts"
import { SessionStore } from "../session/store.ts"
import { EXECUTION_ENDED } from "../session/transition.ts"
import { Harnesses } from "./registry.ts"
import { limitSeen, Subscriptions } from "./subscriptions.ts"

export * as Integration from "./integration.ts"

export type HookCaller = {
  readonly id: SessionId
  readonly harness: string
  readonly process?: number | undefined
}

const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const delivery = yield* Delivery.Service
  const reconcile = yield* Reconcile.Service
  const harnesses = yield* Harnesses.Service
  const plugins = yield* Plugins.Service
  const runtimes = yield* Runtimes.Service
  const subscriptions = yield* Subscriptions.Service
  const layout = yield* Layout
  const path = yield* Path.Path
  const requests = yield* SessionRequests.Service
  const scope = yield* Effect.scope

  const request = Effect.fn("Integration.request")(function* (
    id: SessionId,
    process: number,
    adapter: HarnessDefinition,
    raw: string,
  ) {
    const reported = yield* requestOf(adapter, raw)

    if (reported === undefined) return

    if (adapter.delivery !== "typed" || reported.asks?.type !== "form") return yield* requests.report(id, reported)
    const count = reported.asks.form.fields.length

    const question = Effect.gen(function* () {
      const ends = yield* bus.subscribe([...EXECUTION_ENDED, ProcessEvent.Ended])
      const execution = yield* sessionStore.openExecution(id)

      if (execution === undefined || (yield* sessionStore.currentProcessId(id)) !== process) return

      let expired = false

      yield* Stream.fromSubscription(ends).pipe(
        Stream.filter(
          ({ data }) =>
            data.sessionId === id &&
            ("executionId" in data ? data.executionId === execution : data.processId === process),
        ),
        Stream.runHead,
        Effect.andThen(() => {
          expired = true

          return requests.report(id, { call: reported.call, asks: null })
        }),
        Effect.forkScoped,
      )
      yield* requests.report(id, reported, (reply, closed) =>
        delivery
          .answerQuestion(id, execution, { count, closed }, reply)
          .pipe(Effect.map((message) => (message === undefined ? undefined : { message, expired }))),
      )
    })

    yield* question.pipe(
      Effect.scoped,
      Reactor.logFailure(`answer a question of ${id}`),
      Effect.forkIn(scope, { startImmediately: true }),
    )
  })

  const noteConversation = (definition: HarnessDefinition, who: HookCaller, raw: string) =>
    Effect.gen(function* () {
      const event = definition.harnessSessionIdOf === undefined ? undefined : jsonObject(raw)
      const conversation = event && definition.harnessSessionIdOf?.(event)

      if (conversation) yield* sessionStore.noteConversation(who.id, conversation, who.process)
    })

  const terminalClosed = (who: HookCaller) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(who.id)
      const terminal = session === undefined ? null : terminalOf(session)

      if (
        session === undefined ||
        terminal === null ||
        (who.process !== undefined && who.process !== session.process?.id)
      )
        return false
      const runtime = yield* runtimes.route(terminal.runtime).pipe(Effect.option)

      return Option.isSome(runtime) && !(yield* alive(runtime.value, terminal.target))
    })

  const providerOf = (who: HookCaller) =>
    Effect.map(sessionStore.getSession(who.id), (session) => session?.process?.provider ?? "")

  const withReset = (who: HookCaller, end: ObservedEnd) =>
    Effect.gen(function* () {
      const provider = yield* providerOf(who)
      const now = yield* Clock.currentTimeMillis

      const seen = limitSeen(yield* subscriptions.list, end.harness, provider, now, end.failure ?? "")

      return { ...end, ...seen, resetAt: end.resetAt === undefined ? seen.resetAt : end.resetAt }
    })

  const failedNotice = (id: SessionId, end: ObservedEnd) =>
    Effect.gen(function* () {
      const label = sessionLabel((yield* sessionStore.getSession(id)) ?? { id, title: "" })

      if (!end.limited) return `${label} ended its execution with an error: ${end.failure}`
      const goesOn = goesOnAt(end.resetAt ?? undefined, yield* Clock.currentTimeMillis) === undefined ? "" : GOES_ON

      return `${label} (${end.harness}) hit a usage limit: ${limitText(limitFailure(end.failure ?? "", end.resetAt ?? undefined), end)}${goesOn}`
    })

  const observedEnd = Effect.fn("Integration.observedEnd")((who: HookCaller, end: ObservedEnd) =>
    bus
      .transaction(
        Effect.gen(function* () {
          const written = yield* sessionStore.endObserved(who.id, end, who.process)

          if (written?.closed && end.status === "failed" && !end.own)
            yield* inboxStore.insertInbox({ sessionId: who.id, text: yield* failedNotice(who.id, end) }, end.at)

          return written
        }),
      )
      .pipe(Effect.orDie),
  )

  const executionEnd = Effect.fn("Integration.executionEnd")(function* (who: HookCaller, raw: string) {
    const definition = harnesses.find(who.harness)

    if (definition === undefined) return
    const end = yield* executionEndOf(definition, raw, yield* Clock.currentTimeMillis)

    if (!end) return yield* noteConversation(definition, who, raw)

    if (end.limits !== undefined)
      yield* subscriptions.report({ harness: end.harness, provider: yield* providerOf(who), limits: end.limits })

    if (end.status === "interrupted" && (yield* terminalClosed(who))) {
      yield* Effect.log(`execution end ${who.id} (${end.harness}, interrupted as its terminal closed: an exit)`)

      return yield* reconcile.check(who.id, who.process)
    }

    const written = yield* observedEnd(who, end.limited ? yield* withReset(who, end) : end)

    yield* Effect.log(`execution end ${who.id} (${end.harness}, ${written?.status ?? `${end.status} ignored`})`)
  })

  const prompt = Effect.fn("Integration.prompt")(function* (who: HookCaller, raw: string) {
    const definition = harnesses.find(who.harness)

    if (definition === undefined) return
    yield* noteConversation(definition, who, raw)
    const prompt = promptOf(definition, raw)

    if (prompt === undefined) return

    if ("compacting" in prompt) return yield* reconcile.compaction(who.id, prompt.compacting)

    if ("messageIds" in prompt) {
      if (prompt.refused) return yield* delivery.refused(who.id, prompt.messageIds, prompt.draft)
      const execution = yield* sessionStore.acceptClaim(who.id, prompt.messageIds)

      return execution === undefined ? undefined : { executionId: execution }
    }

    if ("executionId" in prompt) {
      yield* sessionStore.acceptExecution(who.id, prompt.executionId)

      return
    }

    if ("own" in prompt) {
      const execution = yield* sessionStore.startOwnTurn(who.id, yield* Clock.currentTimeMillis, who.process)

      return execution === undefined ? undefined : { executionId: execution }
    }

    const launchMessage =
      who.process === undefined ? undefined : yield* sessionStore.launchExecution(who.id, who.process)

    if (launchMessage !== undefined) {
      yield* sessionStore.acceptExecution(who.id, launchMessage)

      return { executionId: launchMessage }
    }

    const execution = yield* delivery.userPrompt(
      who.id,
      prompt.text,
      yield* Clock.currentTimeMillis,
      who.process,
      definition.promptStartsTurn === true,
    )

    return execution === undefined ? undefined : { executionId: execution }
  })

  const ready = Effect.fn("Integration.ready")(function* (
    id: string,
    pid: number | undefined,
    reported?: { readonly version: string; readonly protocol: number },
    reporter?: number,
  ) {
    const process = yield* sessionStore.patchLive(id, {
      ready: yield* Clock.currentTimeMillis,
      reporter,
      ...(pid !== undefined && { pid }),
      ...(reported !== undefined && { integration: reported }),
    })

    if (process === undefined) return {}
    const executionId = yield* sessionStore.launchExecution(id, process)

    return { processId: process, ...(executionId !== undefined && { executionId }) }
  })

  const refusedUnattended = Effect.fn("Integration.refusedUnattended")(function* (
    id: SessionId,
    adapter: HarnessDefinition,
    raw: string,
  ) {
    if (adapter.delivery !== "typed") return undefined
    const event = jsonObject(raw)
    const plans = event !== undefined && adapter.asksForPlan?.(event) === true

    if (!plans && (yield* requestOf(adapter, raw))?.asks == null) return undefined

    return (yield* sessionStore.unattended(id)) === undefined ? undefined : SessionRequests.NOBODY_HERE
  })

  const guard = Effect.fn("Integration.guard")(
    function* (sessionId: string, raw: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)

      if (row === undefined) return `no session ${sessionId}; the tool call is refused.`

      return yield* Guard.check(
        {
          sessionId: row.id,
          agent: row.agent,
          projectId: row.projectId,
          projectDir: layout.project(row.projectId),
          directory: row.directory,
        },
        raw,
      )
    },
    Effect.provideService(Plugins.Service, plugins),
    Effect.provideService(Path.Path, path),
  )

  const conversation = Effect.fn("Integration.conversation")(
    (id: string, conversation: string, process: number | undefined) =>
      sessionStore.noteConversation(id, conversation, process),
  )

  return { executionEnd, observedEnd, prompt, ready, conversation, guard, refusedUnattended, request }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Integration") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    InboxStore.node,
    SessionStore.node,
    Harnesses.node,
    Plugins.node,
    Runtimes.node,
    Delivery.node,
    Reconcile.node,
    SessionRequests.node,
    Subscriptions.node,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
