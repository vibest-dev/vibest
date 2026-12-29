import { type Environment, EnvironmentFailed, EnvironmentUnavailable, inFlightAction } from "@vibest/schema/environment"
import { Forbidden } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import type { Session as SessionSchema } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { callerTarget, filterCallerEnv } from "../caller.ts"
import { Edges } from "../environment/edges.ts"
import { Environments } from "../environment/environments.ts"
import { Remote } from "../environment/remote.ts"
import { Identity } from "../identity.ts"
import { IssueStore } from "../issue/store.ts"
import { Plugins } from "../plugin.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { defaultSessionName, Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"

export * as Route from "./route.ts"

export interface Parent {
  readonly sessionId: SessionSchema.Id
  readonly projectId: string
  readonly directory: string
}

const refused = (message: string) => new Forbidden({ method: "session.run", message })

const make = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const issueStore = yield* IssueStore.Service
  const plugins = yield* Plugins.Service
  const runtimes = yield* Runtimes.Service
  const environments = yield* Environments.Service
  const remote = yield* Remote.Service
  const edges = yield* Edges.Service
  const secrets = yield* Secret.Service
  const self = yield* Identity.Service

  const endpoints = (projectId: string, input: SessionSchema.RunInput) =>
    Effect.gen(function* () {
      const resolve = (ref: SessionSchema.Ref) => edges.resolve(projectId, ref)

      return {
        from: yield* Effect.forEach(input.from ?? [], resolve),
        to: yield* Effect.forEach(input.to ?? [], resolve),
        with: yield* Effect.forEach(input.with ?? [], resolve),
      }
    })

  const labelFor = (environmentId: Environment.Id) =>
    Effect.map(environments.states, (rows) => {
      const row = rows.find((r) => r.environmentId === environmentId)

      if (row === undefined || row.name.trim() === "") return environmentId

      return rows.some((r) => r.name === row.name && r.environmentId !== environmentId) ? environmentId : row.name
    })

  const linkAfterStart = (
    run: SessionSchema.Ref,
    ends: {
      readonly from: ReadonlyArray<SessionSchema.Ref>
      readonly to: ReadonlyArray<SessionSchema.Ref>
      readonly with: ReadonlyArray<SessionSchema.Ref>
    },
    actor: Actor,
  ) =>
    edges.linkRun(run, ends, actor).pipe(
      Effect.catchTag("EnvironmentUnavailable", (e) =>
        e.environmentId !== undefined && (e.status === "connecting" || e.status === "unreachable")
          ? Effect.flatMap(labelFor(e.environmentId), (who) =>
              Effect.fail(
                new EnvironmentUnavailable({
                  environmentId: e.environmentId,
                  status: e.status,
                  ...(e.targetType !== undefined && { targetType: e.targetType }),
                  message: e.message,
                  action: inFlightAction(who),
                }),
              ),
            )
          : Effect.fail(e),
      ),
    )

  const away = Effect.fn("Route.away")(function* (
    environmentId: Environment.Id,
    input: SessionSchema.RunInput,
    parent: Parent,
    actor: Actor,
  ) {
    yield* environments.known(environmentId)
    const ends = yield* endpoints(parent.projectId, input)
    const bound = input.issueId === undefined ? undefined : yield* issueStore.get(parent.projectId, input.issueId)

    const agent =
      input.agent ??
      (yield* plugins.agent({
        directory: parent.directory,
        parentSessionId: parent.sessionId,
        prompt: input.prompt,
        files: (input.files ?? []).map((f) => f.name),
        issues: bound && [{ ref: `I-${bound.number}`, title: bound.title }],
      }))

    const ran = yield* remote.run(
      environmentId,
      { ...input, agent },
      { project: parent.projectId, session: parent.sessionId },
    )

    const ref = { environmentId, sessionId: ran.sessionId }
    yield* sessionStore.linkSessions(
      [{ from: { environmentId: self.id, sessionId: parent.sessionId }, to: ref }],
      actor,
    )
    yield* linkAfterStart(ref, ends, actor)

    if (bound !== undefined)
      yield* issueStore.update(parent.projectId, bound.issueId, { addSessions: [ref] }, actor).pipe(Effect.orDie)

    return ran
  })

  const here = Effect.fn("Route.here")(function* (input: SessionSchema.RunInput, parent: Parent, actor: Actor) {
    if (input.projectId !== undefined)
      return yield* new EnvironmentFailed({
        message: "--project names a project of another environment; give --environment too",
      })

    if (input.worktreeBase !== undefined && input.worktreeSessionId !== undefined)
      return yield* refused(
        "--worktree-base does not go with --worktree: that session's directory is used as it is, so no new worktree starts",
      )

    const ends = yield* endpoints(parent.projectId, input)
    const all = [...ends.from, ...ends.to, ...ends.with]
    const anyRemoteLink = all.some((ep) => ep.environmentId !== self.id)
    const specs = yield* runtimes.callers
    const at = callerTarget(specs, filterCallerEnv(specs, input.callerEnv), input.runtime, input.runtimeSessionId)

    if ("refused" in at) return yield* refused(at.refused)

    const ran = yield* sessions.run({
      runtimeTarget: at.target,
      root: parent.directory,
      projectId: parent.projectId,
      name: input.title ?? defaultSessionName(input.prompt),
      prompt: input.prompt,
      harness: input.harness,
      provider: input.provider,
      model: input.model,
      env: input.env,
      worktreeBase: input.worktreeBase,
      agent: input.agent,
      worktree:
        input.worktreeSessionId === undefined ? undefined : yield* sessionStore.resolveSession(input.worktreeSessionId),
      split: input.splitSessionId === undefined ? undefined : yield* sessionStore.resolveSession(input.splitSessionId),
      runtime: input.runtime,
      parentSessionId: parent.sessionId,
      request: input.requestId,
      files: input.files,
      issue: input.issueId,
      ...(all.length > 0 &&
        !anyRemoteLink && {
          from: ends.from.map((ep) => ep.sessionId),
          to: ends.to.map((ep) => ep.sessionId),
          with: ends.with.map((ep) => ep.sessionId),
        }),
    })

    if (anyRemoteLink) yield* linkAfterStart({ environmentId: self.id, sessionId: ran.sessionId }, ends, actor)

    return { environmentId: self.id, sessionId: ran.sessionId }
  })

  return {
    run: Effect.fn("Route.run")(
      function* ({ environmentId, ...input }: SessionSchema.RunInput, parent: Parent, actor: Actor) {
        const redacted = { ...input, prompt: secrets.redact(input.prompt) }

        return environmentId === undefined || environmentId === self.id
          ? yield* here(redacted, parent, actor)
          : yield* away(environmentId, redacted, parent, actor)
      },
      Effect.catchTag("LinkRefused", (e) => Effect.fail(refused(e.message))),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Route") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Session.node,
    SessionStore.node,
    IssueStore.node,
    Plugins.node,
    Runtimes.node,
    Environments.node,
    Remote.node,
    Edges.node,
    Secret.node,
    Identity.node,
  ],
})
