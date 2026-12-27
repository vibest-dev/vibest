import { Bus, SessionReported } from "@vibest/core/bus"
import { type HookCaller, Integration } from "@vibest/core/harness/integration"
import { Harnesses, unprovided } from "@vibest/core/harness/registry"
import { SessionChat } from "@vibest/core/session/chat"
import { guardInputOf } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { SessionWriting } from "@vibest/core/session/writing"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { AgentCaller } from "@vibest/protocol/middleware"
import { Session, SessionNotFound } from "@vibest/schema/session"
import { Effect, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { integrationOf, noteOpen, processOf, reader, sessionOf } from "../gates.ts"

export const HookHandler = HttpApiBuilder.group(VibestApi, "server.hook", (handlers) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const integration = yield* Integration.Service
    const writing = yield* SessionWriting.Service
    const chat = yield* SessionChat.Service
    const bus = yield* Bus.Service

    const checkedHarness = (method: string, harness: string) =>
      Effect.gen(function* () {
        const caller = yield* AgentCaller
        const adapter = harnesses.find(harness)

        if (adapter === undefined) return yield* unprovided(harness, harnesses.all)
        const row = yield* sessionStore.sessionIdentity(caller.sessionId)

        if (!row) return yield* new Forbidden({ method, message: `no session ${caller.sessionId}` })

        if (row.harness !== harness)
          return yield* new Forbidden({
            method,
            message: `session ${row.id} runs ${row.harness}, not ${harness}`,
          })

        return { row, adapter }
      })

    const reported = <E>(
      harness: string,
      request: HttpServerRequest.HttpServerRequest,
      report: (who: HookCaller, body: string) => Effect.Effect<unknown, E>,
    ) =>
      Effect.gen(function* () {
        const read = reader(request.headers)
        const id = sessionOf(read)?.id

        if (!Schema.is(Session.Id)(id)) return HttpServerResponse.empty({ status: 204 })
        yield* noteOpen(sessionStore, read, id)
        const body = yield* request.text.pipe(Effect.orElseSucceed(() => ""))
        const answer = yield* report({ id, harness, process: processOf(read) }, body)
        yield* bus.publish(SessionReported, { sessionId: id })

        return answer === undefined ? HttpServerResponse.empty({ status: 204 }) : HttpServerResponse.jsonUnsafe(answer)
      })

    return handlers
      .handle("hook.ready", ({ params: { harness }, payload: { pid, harnessSessionId } }) =>
        Effect.gen(function* () {
          const caller = yield* AgentCaller
          const request = yield* HttpServerRequest.HttpServerRequest
          const read = reader(request.headers)
          const row = yield* sessionStore.sessionIdentity(caller.sessionId)

          if (!row)
            return yield* new SessionNotFound({
              sessionId: caller.sessionId,
              message: `no session ${caller.sessionId}`,
            })

          if (harnessSessionId !== undefined) {
            if (row.parentSessionId === null && harness === row.harness)
              yield* integration.conversation(caller.sessionId, harnessSessionId, processOf(read))

            return {}
          }

          return yield* integration.ready(caller.sessionId, pid, integrationOf(read), processOf(read))
        }),
      )
      .handleRaw("hook.prompt", ({ params: { harness }, request }) => reported(harness, request, integration.prompt))
      .handleRaw("hook.executionEnd", ({ params: { harness }, request }) =>
        reported(harness, request, integration.executionEnd),
      )
      .handleRaw("hook.guard", ({ params: { harness }, request }) =>
        Effect.gen(function* () {
          const { row, adapter } = yield* checkedHarness("hook.guard", harness)
          yield* bus.publish(SessionReported, { sessionId: row.id })
          const body = yield* request.text.pipe(Effect.orElseSucceed(() => ""))

          const formatGuard = (reason: string | undefined) =>
            adapter.guardAnswer === undefined
              ? reason === undefined
                ? {}
                : { deny: reason }
              : adapter.guardAnswer(reason)

          const refused = yield* integration.refusedUnattended(row.id, adapter, body)

          if (refused !== undefined) return HttpServerResponse.jsonUnsafe(formatGuard(refused))

          const call = guardInputOf(adapter, body)

          if (call === undefined) return HttpServerResponse.jsonUnsafe(formatGuard(undefined))

          const answer = yield* integration.guard(row.id, call).pipe(
            Effect.map(formatGuard),
            Effect.catch((e) =>
              Effect.succeed(formatGuard(`vibest could not check this tool call (${String(e)}); it is refused.`)),
            ),
          )

          return HttpServerResponse.jsonUnsafe(answer)
        }),
      )
      .handle("hook.state", ({ params: { harness }, payload }) =>
        Effect.gen(function* () {
          if (harnesses.find(harness) === undefined) return yield* unprovided(harness, harnesses.all)
          const { sessionId } = yield* AgentCaller
          const process = processOf(reader((yield* HttpServerRequest.HttpServerRequest).headers))

          if (!(yield* chat.report(sessionId, process, harness, payload)))
            return yield* new Forbidden({
              method: "hook.state",
              message: `process ${process ?? "(none named)"} of ${sessionId} does not run ${harness}`,
            })
        }),
      )
      .handle("hook.live", ({ params: { harness }, payload }) =>
        Effect.flatMap(checkedHarness("hook.live", harness), ({ row }) => writing.write(row.id, payload)),
      )
      .handleRaw("hook.request", ({ params: { harness }, request }) =>
        Effect.gen(function* () {
          const { row, adapter } = yield* checkedHarness("hook.request", harness)
          const process = processOf(reader(request.headers))

          if (process === undefined || process !== (yield* sessionStore.currentProcessId(row.id)))
            return yield* new Forbidden({
              method: "hook.request",
              message: `process ${process ?? "(none named)"} is not the one ${row.id} runs in now`,
            })

          yield* bus.publish(SessionReported, { sessionId: row.id })

          const answer = yield* integration.request(
            row.id,
            process,
            adapter,
            yield* request.text.pipe(Effect.orElseSucceed(() => "")),
          )

          return answer === undefined
            ? HttpServerResponse.empty({ status: 204 })
            : HttpServerResponse.jsonUnsafe(answer)
        }),
      )
  }),
)
