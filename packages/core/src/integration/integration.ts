import { InvalidRequestError, messageOf } from "@vibest/schema/error"
import {
  Credential as Schemas,
  Integration,
  IntegrationAttemptNotFound,
  IntegrationMethodNotFound,
  IntegrationNotFound,
  type ServiceUnavailableError,
} from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Config, Context, Duration, Effect, Exit, Fiber, Layer, Option, Scope } from "effect"

import { Credential } from "../provider/credential.ts"
import { Provider } from "../provider/provider.ts"

export * as Integrations from "./integration.ts"

export interface OAuthAuthorization {
  readonly url: string
  readonly instructions: string
  readonly callback: Effect.Effect<Schemas.OAuth, unknown>
  readonly submit: (redirect: string) => Effect.Effect<void, unknown>
}

export interface Definition {
  readonly id: string
  readonly name: string
  readonly metadata?: Integration.Info["metadata"]
  readonly methods: ReadonlyArray<Integration.Method>
  readonly authorize?: Effect.Effect<OAuthAuthorization, unknown, Scope.Scope> | undefined
}

type ListError = InvalidRequestError | ServiceUnavailableError

export type Source = Effect.Effect<ReadonlyArray<Definition>, ListError>

type AttemptRef = { readonly integrationId: string; readonly attemptId: Integration.AttemptID }

export interface Interface {
  readonly register: (source: Source) => Effect.Effect<void>
  readonly list: Effect.Effect<ReadonlyArray<Integration.Info>, ListError>
  readonly connectKey: (
    integrationId: string,
    key: string,
    label: string | undefined,
  ) => Effect.Effect<void, IntegrationNotFound | InvalidRequestError | ListError>
  readonly oauth: {
    readonly connect: (
      integrationId: string,
    ) => Effect.Effect<Integration.Attempt, IntegrationNotFound | IntegrationMethodNotFound | ListError>
    readonly status: (input: AttemptRef) => Effect.Effect<Integration.AttemptStatus, IntegrationAttemptNotFound>
    readonly complete: (
      input: AttemptRef & { readonly code: string | undefined },
    ) => Effect.Effect<void, IntegrationAttemptNotFound | InvalidRequestError>
    readonly cancel: (input: AttemptRef) => Effect.Effect<void>
  }
}

export class Service extends Context.Service<Service, Interface>()("vibest/Integrations") {}

const ATTEMPT_LIFETIME = Duration.minutes(10)

type AttemptTime = { readonly created: number; readonly expires: number }

type Attempt =
  | {
      readonly status: "pending"
      readonly integrationId: string
      readonly authorization: OAuthAuthorization
      readonly scope: Scope.Closeable
      readonly time: AttemptTime
    }
  | {
      readonly status: "complete" | "failed" | "expired"
      readonly integrationId: string
      readonly message?: string
      readonly time: AttemptTime
    }

const envSet = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Effect.map((value) => Option.isSome(value) && value.value.length > 0),
    Effect.orElseSucceed(() => false),
  )

const connections = (definition: Definition, saved: ReadonlyArray<Schemas.Entry>) =>
  Effect.gen(function* () {
    const stored = saved
      .filter((credential) => credential.integrationID === definition.id)
      .toSorted((a, b) => Number(b.active) - Number(a.active))

    const names = definition.methods.flatMap((method) => (method.type === "env" ? method.names : []))
    const env = yield* Effect.filter(names, envSet)

    return [
      ...stored.map((credential) => ({
        type: "credential" as const,
        id: credential.id,
        label: credential.label,
        method: credential.value.type,
      })),
      ...env.map((name) => ({ type: "env" as const, name })),
    ]
  })

const freeLabel = (name: string, taken: ReadonlySet<string>) =>
  Array.from({ length: taken.size + 1 }, (_, index) => (index === 0 ? name : `${name} ${index + 1}`)).find(
    (candidate) => !taken.has(candidate),
  ) ?? name

export const make = Effect.gen(function* () {
  const credentials = yield* Credential.Service
  const provider = yield* Provider.Service
  const scope = yield* Scope.Scope
  const sources: Array<Source> = [provider.definitions]
  const attempts = new Map<Integration.AttemptID, Attempt>()

  const register = (source: Source) => Effect.sync(() => void sources.push(source))

  const definitions = Effect.forEach(sources, (source) => source).pipe(Effect.map((lists) => lists.flat()))

  const find = Effect.fn("Integrations.find")(function* (integrationId: string) {
    const found = (yield* definitions).find((definition) => definition.id === integrationId)

    if (found === undefined)
      return yield* new IntegrationNotFound({ integrationId, message: `Integration not found: ${integrationId}` })

    return found
  })

  const list = Effect.gen(function* () {
    const all = (yield* definitions).toSorted((a, b) => a.name.localeCompare(b.name))
    const saved = (yield* credentials.list).toReversed()

    return yield* Effect.forEach(all, (definition) =>
      connections(definition, saved).pipe(
        Effect.map((found): Integration.Info => {
          const info = {
            id: Integration.ID.make(definition.id),
            name: definition.name,
            methods: definition.methods,
            connections: found,
          }

          return definition.metadata === undefined ? info : { ...info, metadata: definition.metadata }
        }),
      ),
    )
  })

  const save = Effect.fn("Integrations.save")(function* (definition: Definition, value: Schemas.Value) {
    const taken = new Set(
      (yield* credentials.list).filter((credential) => credential.integrationID === definition.id).map((c) => c.label),
    )

    yield* credentials.create({
      integrationID: Integration.ID.make(definition.id),
      label: freeLabel(definition.name, taken),
      value,
    })
  })

  const connectKey = Effect.fn("Integrations.connectKey")(function* (
    integrationId: string,
    key: string,
    label: string | undefined,
  ) {
    const definition = yield* find(integrationId)

    if (!definition.methods.some((method) => method.type === "key"))
      return yield* new InvalidRequestError({ message: `${definition.name} has no API key sign-in` })

    yield* label === undefined
      ? save(definition, { type: "key", key })
      : credentials.create({ integrationID: Integration.ID.make(integrationId), label, value: { type: "key", key } })
  })

  const settle = Effect.fn("Integrations.settle")(function* (
    attemptId: Integration.AttemptID,
    definition: Definition,
    exit: Exit.Exit<Option.Option<Schemas.OAuth>, unknown>,
  ) {
    const current = attempts.get(attemptId)

    if (current?.status !== "pending") return

    const saved =
      Exit.isSuccess(exit) && Option.isSome(exit.value)
        ? yield* Effect.exit(save(definition, exit.value.value))
        : undefined

    const outcome = Exit.isFailure(exit)
      ? { status: "failed" as const, message: messageOf(Cause.squash(exit.cause)) }
      : saved === undefined
        ? { status: "expired" as const }
        : Exit.isSuccess(saved)
          ? { status: "complete" as const }
          : { status: "failed" as const, message: messageOf(Cause.squash(saved.cause)) }

    attempts.set(attemptId, { ...outcome, integrationId: current.integrationId, time: current.time })
    yield* Scope.close(current.scope, Exit.void).pipe(Effect.forkIn(scope))
  })

  const sweep = (now: number) =>
    Effect.sync(() => {
      for (const [id, attempt] of attempts)
        if (attempt.status !== "pending" && attempt.time.expires < now) attempts.delete(id)
    })

  const connect = Effect.fn("Integrations.oauth.connect")(function* (integrationId: string) {
    const definition = yield* find(integrationId)

    if (definition.authorize === undefined)
      return yield* new IntegrationMethodNotFound({
        integrationId,
        methodId: "oauth",
        message: `${definition.name} has no OAuth sign-in`,
      })

    const created = yield* Clock.currentTimeMillis
    yield* sweep(created)
    const attemptScope = yield* Scope.fork(scope)

    const authorization = yield* definition.authorize.pipe(
      Scope.provide(attemptScope),
      Effect.tapError(() => Scope.close(attemptScope, Exit.void)),
      Effect.mapError((cause) => new InvalidRequestError({ message: messageOf(cause) })),
    )

    const attemptId = Integration.AttemptID.create()
    const time = { created, expires: created + Duration.toMillis(ATTEMPT_LIFETIME) }
    attempts.set(attemptId, { status: "pending", integrationId, authorization, scope: attemptScope, time })

    const waiter = yield* authorization.callback.pipe(
      Effect.timeoutOption(ATTEMPT_LIFETIME),
      Effect.exit,
      Effect.flatMap((exit) => settle(attemptId, definition, exit)),
      Effect.forkIn(scope),
    )

    yield* Scope.addFinalizer(attemptScope, Fiber.interrupt(waiter))

    return new Integration.Attempt({
      attemptID: attemptId,
      url: authorization.url,
      instructions: authorization.instructions,
      mode: "auto",
      paste: true,
      time,
    })
  })

  const attemptOf = ({ integrationId, attemptId }: AttemptRef) => {
    const attempt = attempts.get(attemptId)

    return attempt === undefined || attempt.integrationId !== integrationId
      ? Effect.fail(
          new IntegrationAttemptNotFound({
            integrationId,
            attemptId,
            message: `OAuth attempt not found: ${attemptId}`,
          }),
        )
      : Effect.succeed(attempt)
  }

  const status = Effect.fn("Integrations.oauth.status")(function* (input: AttemptRef) {
    const attempt = yield* attemptOf(input)

    return attempt.status === "failed"
      ? { status: attempt.status, message: attempt.message ?? "Authorization failed", time: attempt.time }
      : { status: attempt.status, time: attempt.time }
  })

  const complete = Effect.fn("Integrations.oauth.complete")(function* (
    input: AttemptRef & { readonly code: string | undefined },
  ) {
    const attempt = yield* attemptOf(input)

    if (attempt.status !== "pending") return

    if (input.code === undefined)
      return yield* new InvalidRequestError({ message: "Paste the redirect URL from the browser", field: "code" })

    yield* attempt.authorization
      .submit(input.code)
      .pipe(Effect.mapError((cause) => new InvalidRequestError({ message: messageOf(cause), field: "code" })))
  })

  const cancel = Effect.fn("Integrations.oauth.cancel")(function* (input: AttemptRef) {
    const attempt = attempts.get(input.attemptId)

    if (attempt?.status !== "pending" || attempt.integrationId !== input.integrationId) return
    attempts.delete(input.attemptId)
    yield* Scope.close(attempt.scope, Exit.void)
  })

  return Service.of({ register, list, connectKey, oauth: { connect, status, complete, cancel } })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Credential.node, Provider.node] })
