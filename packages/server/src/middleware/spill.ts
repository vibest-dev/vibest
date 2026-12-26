import { RemoteStore } from "@vibest/core/remote/store"
import { Secret } from "@vibest/core/secret/secret"
import { SessionStore } from "@vibest/core/session/store"
import { ToolOutput } from "@vibest/core/tool-output"
import type { CallerIdentity } from "@vibest/protocol/middleware"
import { Output } from "@vibest/protocol/output"
import { MINIMAL_ANSWER, PREFER_HEADER } from "@vibest/schema/headers"
import { Spilled } from "@vibest/schema/spill"
import { SchemaType } from "@vibest/util/schema-type"
import { Context, Data, Effect, Predicate, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

import { reader, resolveCaller, userProject } from "../gates.ts"
import { Requests } from "../requests.ts"

const decoder = new TextDecoder()

const JSON_TYPE = /^application\/json/

const encodeSpilled = Schema.encodeSync(Spilled)

const outputTypes = (): ReadonlyMap<string, string> => {
  const root = Output.document()
  const types = new Map<string, string>()

  for (const [operationId, stated] of Output.all(root)) {
    const declared = SchemaType.declareAt(stated.schema, root, Output.COMPONENTS)

    if (declared !== undefined) types.set(operationId, SchemaType.text(declared))
  }

  return types
}

const preferences = (value: string | undefined) => (value ?? "").split(",").map((part) => part.trim())

type CallerOf = (
  sessionStore: SessionStore.Interface,
  remoteStore: RemoteStore.Interface,
  request: HttpServerRequest.HttpServerRequest,
  method: string,
) => Effect.Effect<CallerIdentity, unknown>

const make = (callerOf: CallerOf) =>
  HttpRouter.middleware(
    Effect.gen(function* () {
      const toolOutput = yield* ToolOutput.Service
      const secrets = yield* Secret.Service
      const sessionStore = yield* SessionStore.Service
      const remoteStore = yield* RemoteStore.Service
      const outputs = yield* Effect.cached(Effect.sync(outputTypes))

      const spill = (request: HttpServerRequest.HttpServerRequest, response: HttpServerResponse.HttpServerResponse) =>
        Effect.gen(function* () {
          const body = response.body
          const endpoint = yield* Requests.endpoint

          if (
            endpoint === undefined ||
            response.status !== 200 ||
            !Predicate.isTagged(body, "Uint8Array") ||
            !JSON_TYPE.test(body.contentType)
          )
            return response

          const method = endpoint.identifier
          const caller = yield* callerOf(sessionStore, remoteStore, request, method)
          const agent = Predicate.isTagged(caller, "Session") || Predicate.isTagged(caller, "Remote")

          const spilled = yield* toolOutput.spillAnswer({
            text: body.text ?? decoder.decode(body.body),
            label: method,
            outputType: Effect.map(outputs, (all) => all.get(method) ?? "unknown"),
            redact: agent ? secrets.redactJson : undefined,
            session: Predicate.isTagged(caller, "Session")
              ? { projectId: caller.projectId, sessionId: caller.sessionId }
              : undefined,
          })

          return spilled === undefined
            ? response
            : yield* HttpServerResponse.json(encodeSpilled(spilled), { status: 200 }).pipe(Effect.orDie)
        }).pipe(Effect.orElseSucceed(() => response))

      return (effect) =>
        Effect.withFiber((fiber) => {
          const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
          const prefer = request.headers[PREFER_HEADER]

          if (prefer === undefined || !prefer.includes(MINIMAL_ANSWER) || !preferences(prefer).includes(MINIMAL_ANSWER))
            return effect

          return Effect.flatMap(effect, (response) => spill(request, response))
        })
    }),
  )

export const middleware = make((sessionStore, remoteStore, request, method) =>
  resolveCaller(sessionStore, remoteStore, request.headers, method),
)

export const tcpMiddleware = make((_sessionStore, _remoteStore, request) =>
  Effect.succeed(Data.taggedEnum<CallerIdentity>().Tcp(userProject(reader(request.headers)))),
)
