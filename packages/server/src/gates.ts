import { App } from "@vibest/core/app"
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
  UserCaller,
  UserMiddleware,
} from "@vibest/protocol/middleware"
import { GENERATION, protocolMismatch } from "@vibest/protocol/protocol"
import type { Declared } from "@vibest/schema/event"
import {
  APP_HEADER,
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
import { ID } from "@vibest/schema/id"
import { PROTOCOL } from "@vibest/schema/version"
import { Data, Effect, Layer, Option, Predicate, Schema } from "effect"
import * as Headers from "effect/http/Headers"
import * as HttpServerRequest from "effect/http/HttpServerRequest"

const SETTLEMENTS: ReadonlySet<string> = new Set(["hook.executionEnd", "hook.prompt"])

export type Read = (name: string) => string | undefined

const utf8 = Option.liftThrowable((value: string) =>
  new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(value, (char) => char.charCodeAt(0))),
)

export const reader =
  (headers: Headers.Headers): Read =>
  (name) =>
    Option.getOrUndefined(Option.flatMap(Headers.get(headers, name), utf8))

const notUtf8 = (headers: Headers.Headers) =>
  Object.keys(headers).find((name) => name.startsWith("vibest-") && Option.isNone(utf8(headers[name]!)))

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

const declaredOf = (read: Read): Declared | undefined => {
  const harness = harnessOf(read)
  const app = harnessOf(read, APP_HEADER)

  if (harness === undefined && app === undefined) return undefined

  return {
    ...(harness !== undefined && { harness: harness.name }),
    ...(harness?.session && { harnessSessionId: harness.session }),
    ...(app !== undefined && { app: app.name }),
    ...(app?.session && { appSessionId: app.session }),
  }
}

const userDeclared = (read: Read) => {
  const declared = declaredOf(read)

  return declared === undefined ? {} : { declared }
}

const PARSES: ReadonlyArray<readonly [string, (read: Read) => boolean]> = [
  [SESSION_HEADER, (read) => sessionOf(read) !== undefined],
  [HARNESS_HEADER, (read) => harnessOf(read) !== undefined],
  [APP_HEADER, (read) => harnessOf(read, APP_HEADER) !== undefined],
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
      Effect.tapError((cause) =>
        Predicate.isObject(cause) &&
        Schema.isSchema(cause.constructor) &&
        Number(cause.constructor.ast.annotations?.httpApiStatus ?? 500) < 500
          ? Effect.void
          : Effect.logError("request failed", { endpoint: endpoint.identifier, cause }),
      ),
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
  NoProject: { readonly row: IdentityRow }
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

    if (project === undefined) return Identity.NoProject({ row })

    if (project !== row.projectId) return Identity.WrongProject({ row, project })
    yield* noteConversation(sessionStore, read, row)

    return Identity.Known({ row })
  })

export const noteOpen = (sessionStore: SessionStore.Interface, read: Read, sessionId: string) =>
  sessionOf(read)?.id === sessionId ? Effect.asVoid(identify(sessionStore, read)) : Effect.void

const generationMismatch = (read: Read, version: string) => {
  const generation = read(GENERATION_HEADER)

  if (generation === String(GENERATION)) return undefined

  return {
    sent: generation ?? null,
    mismatch: {
      protocol: GENERATION,
      version,
      message: `the calling machine speaks generation ${generation ?? "none"}, this vibestd ${version} speaks generation ${GENERATION}`,
    },
  }
}

const protocolRejected = (method: string, rejected: NonNullable<ReturnType<typeof generationMismatch>>) =>
  new ProtocolRejected({ ...rejected.mismatch, method, callerProtocol: rejected.sent })

export const checkProtocol = (sessionStore: SessionStore.Interface, read: Read, version: string) =>
  Effect.gen(function* () {
    yield* noteIntegration(sessionStore, read)

    if (read(VIA_HEADER) !== undefined) return generationMismatch(read, version)

    const sent = read(PROTOCOL_HEADER)

    if (sent === String(PROTOCOL)) return undefined

    return {
      sent: sent ?? null,
      mismatch: protocolMismatch(
        sent === undefined ? undefined : Number(sent),
        PROTOCOL,
        version,
        integrationOf(read)?.version,
      ),
    }
  })

export const userProject = (read: Read) => {
  const projectId = read(PROJECT_HEADER)

  return projectId === undefined || projectId === "" ? {} : { projectId }
}

export const resolveCaller = (
  sessionStore: SessionStore.Interface,
  remoteStore: RemoteStore.Interface,
  headers: Headers.Headers,
  method: string,
) =>
  Effect.gen(function* () {
    const read = reader(headers)
    const bad = (message: string) => new InvalidCaller({ method, message })
    const invalid = notUtf8(headers)

    if (invalid !== undefined) return yield* bad(`${method}: the ${invalid} header is not UTF-8`)
    const unparsed = malformed(read)

    if (unparsed !== undefined) return yield* bad(`${method}: the ${unparsed} header does not parse`)
    const session = sessionOf(read)
    const via = read(VIA_HEADER)

    if (via !== undefined) {
      const remote = viaOrigin(via)

      if (remote === undefined || !ID.test(remote))
        return yield* bad(`${method} came through ${VIA_HEADER} without a valid machine id`)

      if (method !== "remote.hello" && !(yield* remoteStore.remoteKnown(remote)))
        return yield* bad(`remote ${remote} has not said remote.hello; call it first`)
      const project = read(PROJECT_HEADER)

      return Callers.Remote({
        remoteId: remote,
        ...(project !== undefined && project !== "" && { projectId: project }),
        ...(session === undefined ? userDeclared(read) : { sessionId: session.id }),
      })
    }

    if (session === undefined) return Callers.Cli({ ...userProject(read), ...userDeclared(read) })
    const who = yield* identify(sessionStore, read)

    if (Predicate.isTagged(who, "NoSession"))
      return yield* new SessionNotFound({ sessionId: session.id, message: `no session ${session.id}` })

    if (Predicate.isTagged(who, "NoProject"))
      return yield* bad(`${method} claims session ${who.row.id} without ${PROJECT_HEADER} (VIBEST_PROJECT_ID)`)

    if (Predicate.isTagged(who, "WrongProject"))
      return yield* bad(
        `${method} claims project ${who.project}; session ${who.row.id} is in project ${who.row.projectId}`,
      )

    return Callers.Session({
      sessionId: who.row.id,
      projectId: who.row.projectId,
    })
  })

export const integrationOf = (read: Read) => {
  const version = integrationVersion(read(USER_AGENT_HEADER))

  if (!version) return undefined
  const protocol = Number(read(PROTOCOL_HEADER) ?? "0")

  return { version, protocol: Number.isFinite(protocol) ? protocol : 0 }
}

const noteIntegration = (sessionStore: SessionStore.Interface, read: Read): Effect.Effect<void> =>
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

    return RemoteCallsMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const read = reader((yield* HttpServerRequest.HttpServerRequest).headers)

        if (read(VIA_HEADER) === undefined) return yield* effect

        const rejected = generationMismatch(read, version)

        if (rejected) return yield* protocolRejected(endpoint.identifier, rejected)

        if (!REMOTE_CALLS.has(endpoint.identifier))
          return yield* new InvalidCaller({
            method: endpoint.identifier,
            message: `a remote vibestd may not call ${endpoint.identifier}`,
          })

        return yield* effect
      }),
    )
  }),
)

export const ProtocolMiddlewareLive = Layer.effect(
  ProtocolMiddleware,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const { version } = yield* App.Service

    return ProtocolMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const rejected = yield* checkProtocol(sessionStore, reader(request.headers), version)

        if (rejected) return yield* protocolRejected(endpoint.identifier, rejected)

        return yield* effect
      }),
    )
  }),
)

const callerOf = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service

  return (method: string) =>
    Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      resolveCaller(sessionStore, remoteStore, request.headers, method),
    )
})

export const CallerMiddlewareLive = Layer.mergeAll(
  Layer.effect(
    CallerMiddleware,
    Effect.map(callerOf, (caller) =>
      CallerMiddleware.of((effect, { endpoint }) =>
        Effect.flatMap(caller(endpoint.identifier), (c) => Effect.provideService(effect, Caller, c)),
      ),
    ),
  ),
  Layer.effect(
    StableCallerMiddleware,
    Effect.map(callerOf, (caller) =>
      StableCallerMiddleware.of((effect, { endpoint }) =>
        caller(endpoint.identifier).pipe(
          Effect.catchTag("SessionNotFound", (e) => new NoSuchSession({ id: e.sessionId, message: e.message })),
          Effect.flatMap((c) => Effect.provideService(effect, Caller, c)),
        ),
      ),
    ),
  ),
)

export const forwardedUser = (c: CallerIdentity) => Predicate.isTagged(c, "Remote") && c.sessionId === undefined

export const userRefused = (method: string) => `only the user runs ${method}`

export const askedHere = (method: string, things: string) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    reader(request.headers)(VIA_HEADER) !== undefined
      ? Effect.fail(new Forbidden({ method, message: `a remote asks for this machine's ${things} only` }))
      : Effect.void,
  )

export const CallerGuardsLive = Layer.mergeAll(
  Layer.succeed(
    UserMiddleware,
    UserMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const c = yield* Caller

        if (Predicate.isTagged(c, "Cli") || Predicate.isTagged(c, "Tcp") || forwardedUser(c))
          return yield* Effect.provideService(effect, UserCaller, c)

        return yield* new Forbidden({
          method: endpoint.identifier,
          message: userRefused(endpoint.identifier),
          actionBy: "user",
        })
      }),
    ),
  ),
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
              ? `${endpoint.identifier} is ${c.sessionId}'s own, on the machine it runs on`
              : `${endpoint.identifier} is an agent's own`,
        })
      }),
    ),
  ),
)
