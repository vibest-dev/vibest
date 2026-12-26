import { App } from "@vibest/core/app"
import { Declarations } from "@vibest/core/declared"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { SessionNotFound } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import { ServerStopping, Forbidden, InvalidCaller, ProtocolRejected } from "@vibest/protocol/errors"
import {
  AdmissionMiddleware,
  DefectMiddleware,
  AgentCaller,
  AgentMiddleware,
  Caller,
  type CallerIdentity,
  CallerMiddleware,
  NoSuchSession,
  ProtocolMiddleware,
  RemoteCallsMiddleware,
  StableCallerMiddleware,
} from "@vibest/protocol/middleware"
import { GENERATION, protocolMismatch } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import {
  APP_HEADER,
  DIRECTORY_HEADER,
  GENERATION_HEADER,
  HARNESS_HEADER,
  integrationVersion,
  parseItem,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  SESSION_HEADER,
  USER_AGENT_HEADER,
  VIA_HEADER,
  viaOrigin,
} from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { LocalPath } from "@vibest/schema/local-path"
import { PROTOCOL } from "@vibest/schema/version"
import { Context, Data, Effect, Layer, Predicate, Schema } from "effect"
import * as Headers from "effect/http/Headers"
import * as HttpServerRequest from "effect/http/HttpServerRequest"

const SETTLEMENTS: ReadonlySet<string> = new Set(["hook.executionEnd", "hook.prompt"])
const PROTOCOL_STRING = String(PROTOCOL)
const UTF8 = new TextDecoder("utf-8", { fatal: true })

export type Read = (name: string) => string | undefined

const decodeUtf8 = (value: string): string | undefined => {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) >= 128) {
      const bytes = new Uint8Array(value.length)

      for (let j = 0; j < value.length; j++) bytes[j] = value.charCodeAt(j)

      try {
        return UTF8.decode(bytes)
      } catch {
        return undefined
      }
    }
  }

  return value
}

export const reader =
  (headers: Headers.Headers): Read =>
  (name) => {
    const raw = headers[name] ?? headers[name.toLowerCase()]

    return raw === undefined ? undefined : decodeUtf8(raw)
  }

const notUtf8 = (headers: Headers.Headers) => {
  for (const name in headers) {
    if (name.startsWith("vibest-") && decodeUtf8(headers[name]!) === undefined) return name
  }

  return undefined
}

const itemOf = (read: Read, name: string) => {
  const value = read(name)

  return value === undefined ? undefined : parseItem(value)
}

export const sessionOf = (read: Read) => {
  const item = itemOf(read, SESSION_HEADER)

  if (item === undefined || !item.token) return undefined
  const process = item.params.process

  return {
    id: String(item.value),
    process: Number.isSafeInteger(process) && Number(process) > 0 ? Number(process) : undefined,
  }
}

export const harnessOf = (read: Read, name = HARNESS_HEADER) => {
  const item = itemOf(read, name)

  if (item === undefined || !item.token) return undefined
  const session = item.params.session

  return { name: String(item.value), session: Predicate.isString(session) ? session : undefined }
}

export const processOf = (read: Read) => sessionOf(read)?.process

const userDeclared = (read: Read) => {
  const declared = Declarations.declared(harnessOf(read), harnessOf(read, APP_HEADER))

  return declared === undefined ? {} : { declared }
}

const PARSES: ReadonlyArray<readonly [string, (read: Read) => boolean]> = [
  [SESSION_HEADER, (read) => sessionOf(read) !== undefined],
  [HARNESS_HEADER, (read) => harnessOf(read) !== undefined],
  [APP_HEADER, (read) => harnessOf(read, APP_HEADER) !== undefined],
  [DIRECTORY_HEADER, (read) => Schema.is(LocalPath)(read(DIRECTORY_HEADER))],
]

const malformed = (read: Read) => PARSES.find(([name, parses]) => read(name) !== undefined && !parses(read))?.[0]

export const admit = <A, E, R, A2, E2>(
  drain: Drain.Interface,
  label: string,
  settlement: boolean,
  effect: Effect.Effect<A, E, R>,
  stopping: Effect.Effect<A2, E2>,
) =>
  Effect.acquireUseRelease(
    drain.admit(label, settlement),
    (leave): Effect.Effect<A | A2, E | E2, R> => (leave ? effect : stopping),
    (leave) => leave ?? Effect.void,
  )

export const DefectLive = Layer.succeed(
  DefectMiddleware,
  DefectMiddleware.of((effect, { endpoint }) =>
    effect.pipe(
      Effect.tapError((cause) => {
        const status =
          Predicate.isObject(cause) && Schema.isSchema(cause.constructor)
            ? Number(cause.constructor.ast.annotations?.httpApiStatus ?? 500)
            : 500

        if (status < 500) return Effect.void

        return (status === 503 ? Effect.logWarning : Effect.logError)("request failed", {
          endpoint: endpoint.identifier,
          cause,
        })
      }),
    ),
  ),
)

export const AdmissionLive = Layer.effect(
  AdmissionMiddleware,
  Effect.gen(function* () {
    const drain = yield* Drain.Service

    return AdmissionMiddleware.of((effect, { endpoint }) =>
      admit(
        drain,
        endpoint.identifier,
        SETTLEMENTS.has(endpoint.identifier),
        effect,
        Effect.fail(new ServerStopping({ method: endpoint.identifier })),
      ),
    )
  }),
)

const noteConversation = (sessionStore: SessionStore.Interface, read: Read, row: { id: string; harness: string }) =>
  Effect.gen(function* () {
    const harness = harnessOf(read)
    const conversation = harness?.session

    if (!conversation || harness?.name !== row.harness) return

    yield* sessionStore.noteConversation(row.id, conversation, processOf(read))
  })

type IdentityRow = NonNullable<Effect.Success<ReturnType<SessionStore.Interface["sessionIdentity"]>>>

type Identity = Data.TaggedEnum<{
  NoSession: { readonly id: string | undefined }
  WrongProject: { readonly row: IdentityRow; readonly project: string }
  Known: { readonly row: IdentityRow }
}>

const Identity = Data.taggedEnum<Identity>()

const Callers = Data.taggedEnum<CallerIdentity>()

export const identify = (sessionStore: SessionStore.Interface, read: Read) =>
  Effect.gen(function* () {
    const id = sessionOf(read)?.id
    const row = id ? yield* sessionStore.sessionIdentity(id) : undefined

    if (!row) return Identity.NoSession({ id })
    const project = read(PROJECT_HEADER)

    if (project !== undefined && project !== row.projectId) return Identity.WrongProject({ row, project })
    yield* noteConversation(sessionStore, read, row)

    return Identity.Known({ row })
  })

export const noteOpen = (sessionStore: SessionStore.Interface, read: Read, sessionId: string) =>
  sessionOf(read)?.id === sessionId ? Effect.asVoid(identify(sessionStore, read)) : Effect.void

type Rejected = Omit<ConstructorParameters<typeof ProtocolRejected>[0], "method">

const generationMismatch = (read: Read, version: string): Rejected | undefined => {
  const generation = read(GENERATION_HEADER)

  if (generation === String(GENERATION)) return undefined

  return {
    protocol: PROTOCOL,
    version,
    message: `the calling environment speaks generation ${generation ?? "none"}, this vibestd ${version} speaks generation ${GENERATION}`,
    callerProtocol: read(PROTOCOL_HEADER) ?? null,
    generation: GENERATION,
    callerGeneration: generation ?? null,
  }
}

export const protocolRejected = (method: string, rejected: Rejected) => new ProtocolRejected({ ...rejected, method })

export const checkProtocol = (
  sessionStore: Pick<SessionStore.Interface, "noteIntegration">,
  read: Read,
  version: string,
) =>
  Effect.gen(function* () {
    if (read(VIA_HEADER) !== undefined) return generationMismatch(read, version)
    yield* noteIntegration(sessionStore, read)

    const sent = read(PROTOCOL_HEADER)

    if (sent === String(PROTOCOL)) return undefined

    return {
      ...protocolMismatch(
        sent === undefined ? undefined : Number(sent),
        PROTOCOL,
        version,
        integrationOf(read)?.version,
      ),
      callerProtocol: sent ?? null,
    } satisfies Rejected
  })

export const userProject = (read: Read) => {
  const projectId = read(PROJECT_HEADER)

  return projectId === undefined || projectId === "" ? {} : { projectId }
}

const resolveCallerSync = (
  headers: Headers.Headers,
  method: string,
):
  | { readonly kind: "ok"; readonly caller: CallerIdentity }
  | { readonly kind: "bad"; readonly error: InvalidCaller }
  | undefined => {
  const invalid = notUtf8(headers)

  if (invalid !== undefined) {
    return {
      kind: "bad",
      error: new InvalidCaller({ method, message: `${method}: the ${invalid} header is not UTF-8` }),
    }
  }

  if (
    headers[SESSION_HEADER] === undefined &&
    headers[VIA_HEADER] === undefined &&
    headers[HARNESS_HEADER] === undefined &&
    headers[APP_HEADER] === undefined &&
    headers[DIRECTORY_HEADER] === undefined
  ) {
    const rawProject = headers[PROJECT_HEADER]
    const projectId = rawProject === undefined ? undefined : decodeUtf8(rawProject)

    return {
      kind: "ok",
      caller: Callers.Cli(projectId === undefined || projectId === "" ? {} : { projectId }),
    }
  }

  return undefined
}

export const resolveCaller = (
  sessionStore: SessionStore.Interface,
  remoteStore: RemoteStore.Interface,
  headers: Headers.Headers,
  method: string,
): Effect.Effect<CallerIdentity, InvalidCaller | SessionNotFound> => {
  const fast = resolveCallerSync(headers, method)

  if (fast !== undefined) return fast.kind === "ok" ? Effect.succeed(fast.caller) : Effect.fail(fast.error)

  return Effect.gen(function* () {
    const bad = (message: string) => new InvalidCaller({ method, message })
    const read = reader(headers)
    const unparsed = malformed(read)

    if (unparsed !== undefined) return yield* bad(`${method}: the ${unparsed} header does not parse`)
    const session = sessionOf(read)
    const via = read(VIA_HEADER)

    if (via !== undefined) {
      const remote = viaOrigin(via)

      if (remote === undefined || !Schema.is(Environment.Id)(remote))
        return yield* bad(`${method} came through ${VIA_HEADER} without a valid environment id`)

      if (session !== undefined && !Schema.is(SessionId)(session.id))
        return yield* bad("A forwarded caller requires a full session ID")

      if (method !== "remote.hello" && !(yield* remoteStore.remoteKnown(remote)))
        return yield* bad(`remote ${remote} has not said remote.hello; call it first`)
      const project = read(PROJECT_HEADER)

      return Callers.Remote({
        remoteId: remote,
        ...(project !== undefined && project !== "" && { projectId: project }),
        ...(session === undefined ? userDeclared(read) : { sessionId: session.id }),
      })
    }

    if (session === undefined) {
      const directory = read(DIRECTORY_HEADER)

      return Callers.Cli({
        ...userProject(read),
        ...(directory !== undefined && { directory }),
        ...userDeclared(read),
      })
    }

    const who = yield* identify(sessionStore, read)

    if (Predicate.isTagged(who, "NoSession"))
      return yield* new SessionNotFound({ sessionId: session.id, message: `no session ${session.id}` })

    if (Predicate.isTagged(who, "WrongProject"))
      return yield* bad(
        `${method} claims project ${who.project}; session ${who.row.id} is in project ${who.row.projectId}`,
      )

    return Callers.Session({
      sessionId: who.row.id,
      projectId: who.row.projectId,
    })
  })
}

export const integrationOf = (read: Read) => {
  const version = integrationVersion(read(USER_AGENT_HEADER))

  if (!version) return undefined
  const protocol = Number(read(PROTOCOL_HEADER) ?? "0")

  return { version, protocol: Number.isFinite(protocol) ? protocol : 0 }
}

const noteIntegration = (
  sessionStore: Pick<SessionStore.Interface, "noteIntegration">,
  read: Read,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const sessionId = sessionOf(read)?.id
    const integration = integrationOf(read)

    if (!sessionId || !integration) return

    yield* sessionStore.noteIntegration(sessionId, integration, processOf(read))
  })

export const RemoteCallsLive = Layer.effect(
  RemoteCallsMiddleware,
  Effect.gen(function* () {
    const { version } = yield* App.Service

    const checkRemote = (
      request: HttpServerRequest.HttpServerRequest,
      method: string,
    ): Effect.Effect<void, InvalidCaller | ProtocolRejected> => {
      if (request.headers[VIA_HEADER] === undefined) return Effect.void
      const read = reader(request.headers)

      if (read(VIA_HEADER) === undefined) return Effect.void
      const rejected = generationMismatch(read, version)

      if (rejected) return Effect.fail(protocolRejected(method, rejected))

      if (!REMOTE_CALLS.has(method))
        return Effect.fail(new InvalidCaller({ method, message: `a remote vibestd may not call ${method}` }))

      return Effect.void
    }

    return RemoteCallsMiddleware.of((effect, { endpoint }) =>
      Effect.withFiber((fiber) => {
        const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)

        if (request.headers[VIA_HEADER] === undefined) return effect

        return Effect.andThen(checkRemote(request, endpoint.identifier), effect)
      }),
    )
  }),
)

export const ProtocolMiddlewareLive = Layer.effect(
  ProtocolMiddleware,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const { version } = yield* App.Service

    const checkRequest = (request: HttpServerRequest.HttpServerRequest, method: string) =>
      Effect.flatMap(checkProtocol(sessionStore, reader(request.headers), version), (rejected) =>
        rejected ? Effect.fail(protocolRejected(method, rejected)) : Effect.void,
      )

    return ProtocolMiddleware.of((effect, { endpoint }) =>
      Effect.withFiber((fiber) => {
        const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)

        if (
          request.headers[VIA_HEADER] === undefined &&
          request.headers[SESSION_HEADER] === undefined &&
          request.headers[PROTOCOL_HEADER] === PROTOCOL_STRING
        )
          return effect

        return Effect.andThen(checkRequest(request, endpoint.identifier), effect)
      }),
    )
  }),
)

const callerServices = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service

  return { sessionStore, remoteStore }
})

export const CallerMiddlewareLive = Layer.mergeAll(
  Layer.effect(
    CallerMiddleware,
    Effect.map(callerServices, ({ sessionStore, remoteStore }) =>
      CallerMiddleware.of((effect, { endpoint }) =>
        Effect.withFiber((fiber) => {
          const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
          const fast = resolveCallerSync(request.headers, endpoint.identifier)

          if (fast !== undefined) {
            return fast.kind === "ok" ? Effect.provideService(effect, Caller, fast.caller) : Effect.fail(fast.error)
          }

          return Effect.flatMap(resolveCaller(sessionStore, remoteStore, request.headers, endpoint.identifier), (c) =>
            Effect.provideService(effect, Caller, c),
          )
        }),
      ),
    ),
  ),
  Layer.effect(
    StableCallerMiddleware,
    Effect.map(callerServices, ({ sessionStore, remoteStore }) =>
      StableCallerMiddleware.of((effect, { endpoint }) =>
        Effect.withFiber((fiber) => {
          const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
          const fast = resolveCallerSync(request.headers, endpoint.identifier)

          if (fast !== undefined) {
            return fast.kind === "ok" ? Effect.provideService(effect, Caller, fast.caller) : Effect.fail(fast.error)
          }

          return resolveCaller(sessionStore, remoteStore, request.headers, endpoint.identifier).pipe(
            Effect.catchTag("SessionNotFound", (e) => new NoSuchSession({ id: e.sessionId, message: e.message })),
            Effect.flatMap((c) => Effect.provideService(effect, Caller, c)),
          )
        }),
      ),
    ),
  ),
)

export const CallerGuardsLive = Layer.mergeAll(
  Layer.succeed(
    AgentMiddleware,
    AgentMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const c = yield* Caller

        if (Predicate.isTagged(c, "Session")) return yield* Effect.provideService(effect, AgentCaller, c)

        return yield* new Forbidden({
          method: endpoint.identifier,
          message:
            Predicate.isTagged(c, "Remote") && c.sessionId !== undefined
              ? `${endpoint.identifier} is ${c.sessionId}'s own, on the environment it runs in`
              : `${endpoint.identifier} is an agent's own`,
        })
      }),
    ),
  ),
)
