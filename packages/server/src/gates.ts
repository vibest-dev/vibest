import { App } from "@vibest/core/app"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { SessionNotFound } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FORWARDED_CALLS, REMOTE_CALLS } from "@vibest/protocol/access"
import { ServerStopping, Forbidden, InvalidCaller, ProtocolRejected } from "@vibest/protocol/errors"
import {
  AdmissionMiddleware,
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
import {
  CALLER_HEADER,
  HARNESS_HEADER,
  HARNESS_SESSION_HEADER,
  HOST_HEADER,
  HOST_SESSION_HEADER,
  PLUGIN_VERSION_HEADER,
  PROCESS_HEADER,
  PROJECT_HEADER,
  GENERATION,
  GENERATION_HEADER,
  PROTOCOL_HEADER,
  protocolMismatch,
  REMOTE_BY_HEADER,
  REMOTE_BY_USER,
  REMOTE_HEADER,
  REMOTE_PROJECT_HEADER,
  SESSION_HEADER,
} from "@vibest/protocol/protocol"
import type { CallerHarness, Sender } from "@vibest/schema/event"
import { ID, SessionPrefix } from "@vibest/schema/id"
import { PROTOCOL } from "@vibest/schema/version"
import { Data, Effect, Layer, Option, Predicate } from "effect"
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

export const processOf = (read: Read) => {
  const process = Number(read(PROCESS_HEADER))

  return Number.isSafeInteger(process) && process > 0 ? process : undefined
}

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
    const conversation = read(HARNESS_SESSION_HEADER)

    if (!conversation || read(HARNESS_HEADER) !== row.harness) return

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
    const id = read(SESSION_HEADER)
    const row = id ? yield* sessionStore.sessionIdentity(id) : undefined

    if (!row) return Identity.NoSession({ id })
    const project = read(PROJECT_HEADER)

    if (project === undefined) return Identity.NoProject({ row })

    if (project !== row.projectId) return Identity.WrongProject({ row, project })
    yield* noteConversation(sessionStore, read, row)

    return Identity.Known({ row })
  })

export const noteOpen = (sessionStore: SessionStore.Interface, read: Read, sessionId: string) =>
  read(SESSION_HEADER) === sessionId ? Effect.asVoid(identify(sessionStore, read)) : Effect.void

const generationMismatch = (read: Read, version: string) => {
  const generation = read(GENERATION_HEADER)

  if (generation === String(GENERATION)) return undefined

  return {
    sent: generation ?? null,
    mismatch: {
      protocol: GENERATION,
      version,
      message: `the calling machine speaks generation ${generation ?? "none"}, this vibestd ${version} speaks generation ${GENERATION}`,
      action: "vibest update",
    },
  }
}

const protocolRejected = (method: string, rejected: NonNullable<ReturnType<typeof generationMismatch>>) =>
  new ProtocolRejected({ ...rejected.mismatch, method, callerProtocol: rejected.sent })

export const checkProtocol = (sessionStore: SessionStore.Interface, read: Read, version: string) =>
  Effect.gen(function* () {
    yield* noteIntegration(sessionStore, read)

    if (read(CALLER_HEADER) === "remote") return generationMismatch(read, version)

    const sent = read(PROTOCOL_HEADER)

    if (sent === String(PROTOCOL)) return undefined

    return {
      sent: sent ?? null,
      mismatch: protocolMismatch(
        sent === undefined ? undefined : Number(sent),
        PROTOCOL,
        version,
        read(PLUGIN_VERSION_HEADER),
      ),
    }
  })

const declaredOf = (read: Read) => {
  const harness = read(HARNESS_HEADER)
  const harnessSessionId = read(HARNESS_SESSION_HEADER)
  const host = read(HOST_HEADER)
  const hostSessionId = read(HOST_SESSION_HEADER)

  const declared: CallerHarness = {
    ...(harness && { harness }),
    ...(harnessSessionId && { harnessSessionId }),
    ...(host && { host }),
    ...(hostSessionId && { hostSessionId }),
  }

  return Object.keys(declared).length === 0 ? {} : { declared }
}

export const userSender = (caller: CallerIdentity): Sender => ({
  type: "user",
  ...((Predicate.isTagged(caller, "Cli") || Predicate.isTagged(caller, "Remote")) && caller.declared),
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
    const kind = Headers.get(headers, CALLER_HEADER)
    const sessionId = Headers.get(headers, SESSION_HEADER)
    const bad = (message: string) => new InvalidCaller({ method, message })
    const invalid = notUtf8(headers)

    if (invalid !== undefined) return yield* bad(`${method}: the ${invalid} header is not UTF-8`)

    if (Option.isNone(kind))
      return yield* bad(`${method} needs an ${CALLER_HEADER} header (cli or session); it does not default to cli`)

    if (kind.value === "remote") {
      const remote = read(REMOTE_HEADER)

      if (remote === undefined || !ID.test(remote))
        return yield* bad(`${method} claims remote without a valid ${REMOTE_HEADER}`)

      if (Option.isSome(sessionId)) return yield* bad(`${method} claims remote and a session id`)

      if (method !== "remote.hello" && !(yield* remoteStore.remoteKnown(remote)))
        return yield* bad(`remote ${remote} has not said remote.hello; call it first`)
      const by = read(REMOTE_BY_HEADER)

      if (
        (by === undefined && FORWARDED_CALLS.has(method)) ||
        (by !== undefined && by !== REMOTE_BY_USER && !SessionPrefix.test(by))
      )
        return yield* bad(`${method} is forwarded for the user or for a session; ${REMOTE_BY_HEADER} says neither`)
      const project = read(REMOTE_PROJECT_HEADER)

      return Callers.Remote({
        remoteId: remote,
        ...(project !== undefined && { projectId: project }),
        ...(by !== undefined && by !== REMOTE_BY_USER ? { session: by } : declaredOf(read)),
      })
    }

    if (kind.value === "cli") {
      if (Option.isSome(sessionId)) return yield* bad(`${method} claims cli and a session id`)

      return Callers.Cli({ ...userProject(read), ...declaredOf(read) })
    }

    if (kind.value === "session") {
      if (Option.isNone(sessionId) || sessionId.value.trim() === "")
        return yield* bad(`${method} claims session without a session id`)

      const who = yield* identify(sessionStore, read)

      if (Predicate.isTagged(who, "NoSession"))
        return yield* new SessionNotFound({ sessionId: sessionId.value, message: `no session ${sessionId.value}` })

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
    }

    return yield* bad(`${method} has caller ${kind.value}; expected cli or session`)
  })

export const integrationOf = (read: Read) => {
  const version = read(PLUGIN_VERSION_HEADER)

  if (!version) return undefined
  const protocol = Number(read(PROTOCOL_HEADER) ?? "0")

  return { version, protocol: Number.isFinite(protocol) ? protocol : 0 }
}

const noteIntegration = (sessionStore: SessionStore.Interface, read: Read): Effect.Effect<void> =>
  Effect.gen(function* () {
    const sessionId = read(SESSION_HEADER)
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

        if (read(CALLER_HEADER) !== "remote") return yield* effect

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

export const userRefused = (method: string) => `only the user runs ${method}`

export const askedHere = (method: string, things: string) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    reader(request.headers)(CALLER_HEADER) === "remote"
      ? Effect.fail(new Forbidden({ method, message: `a remote asks for this machine's ${things} only` }))
      : Effect.void,
  )

export const CallerGuardsLive = Layer.mergeAll(
  Layer.succeed(
    UserMiddleware,
    UserMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const c = yield* Caller

        if (Predicate.isTagged(c, "Cli") || Predicate.isTagged(c, "Tcp"))
          return yield* Effect.provideService(effect, UserCaller, c)

        return yield* new Forbidden({ method: endpoint.identifier, message: userRefused(endpoint.identifier) })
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
          message: `${endpoint.identifier} is an agent's own`,
        })
      }),
    ),
  ),
)
