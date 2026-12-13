import { Bus } from "@vibest/core/bus"
import { attachPlace, filterCallerEnv, specHits } from "@vibest/core/caller"
import { Route } from "@vibest/core/dispatch/route"
import { IssueStore } from "@vibest/core/issue/store"
import { Edges } from "@vibest/core/machine/edges"
import { Remote } from "@vibest/core/machine/remote"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { SessionNotFound, Session } from "@vibest/core/session"
import { SessionLaunch } from "@vibest/core/session/entry"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { ProjectId, SessionId } from "@vibest/schema/id"
import { DEFAULT_LIMIT, pageReply, pageRequest } from "@vibest/schema/page"
import {
  AmbiguousSession,
  type Delivery,
  type EdgeSpec,
  SessionLaunchFailed,
  NoCallingSession,
  NoRuntime,
  RuntimeUnreachable,
} from "@vibest/schema/session"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import * as CallerChecks from "./caller.ts"
import type { MethodOf } from "./caller.ts"
import { issueScope, Routing } from "./remote.ts"

export const SessionHandler = HttpApiBuilder.group(VibestApi, "server.session", (handlers) =>
  Effect.gen(function* () {
    const {
      project: scope,
      readProject,
      machineFromCaller,
      actor,
      actorOf,
      sessionInOwnProject,
    } = yield* CallerChecks.Service

    const { reach, listScope } = yield* Routing
    const secrets = yield* Secret.Service
    const listing = yield* Listing.Service
    const sessions = yield* Session.Service
    const sessionLaunch = yield* SessionLaunch.Service
    const sessionStore = yield* SessionStore.Service
    const issueStore = yield* IssueStore.Service
    const runtimes = yield* Runtimes.Service
    const remoteService = yield* Remote.Service
    const bus = yield* Bus.Service
    const route = yield* Route.Service
    const edges = yield* Edges.Service

    const startedByRemote = (
      scope: NonNullable<Parameters<typeof sessionStore.resolveSession>[1]>,
      id: string,
      direct: boolean,
    ) =>
      Effect.gen(function* () {
        if (scope.session === undefined) return true
        const route = direct ? yield* sessionStore.creatorOf(id) : yield* sessionStore.nearestAlive(id)

        return (
          route !== undefined && "remote" in route && route.remote === scope.remote && route.session === scope.session
        )
      })

    const linkedTargets = (scope: { readonly session?: string | undefined }) =>
      scope.session === undefined
        ? Effect.succeed([])
        : Effect.map(sessionStore.linksFrom(scope.session), (links) =>
            links.flatMap((link) => (link.remote === "" ? [link.session] : [])),
          )

    const linkedFrom = (scope: { readonly session?: string | undefined }, target: string) =>
      Effect.map(linkedTargets(scope), (targets) => targets.includes(target))

    const linkedMatch = (scope: { readonly session?: string | undefined }, input: string, missing: SessionNotFound) =>
      Effect.gen(function* () {
        const matches = (yield* linkedTargets(scope)).filter((id) => id.startsWith(input))

        if (matches.length > 1) return yield* new AmbiguousSession({ prefix: input, matches })

        return matches.length === 1 ? matches[0]! : yield* missing
      })

    const managed = (method: MethodOf<"owner">, input: string) =>
      Effect.gen(function* () {
        const { c, scope } = yield* reach(method)
        const id = yield* sessionStore.resolveSession(input, scope)

        if (c === undefined) {
          if (scope !== undefined && !(yield* startedByRemote(scope, id, false)))
            return yield* new Forbidden({
              method,
              message: `${id} was not started by the session that called; a session manages only the sessions it started`,
            })

          return id
        }

        const session = yield* sessionStore.getSession(id)

        if (!session) return yield* new SessionNotFound({ sessionId: id, message: `no session ${id}` })

        const manager = yield* sessionStore.nearestAlive(id)

        if (
          Predicate.isTagged(c, "Session") &&
          (manager === undefined || !("local" in manager) || manager.local !== c.sessionId)
        )
          return yield* new Forbidden({
            method,
            message: `${id} was not started by this session; a session manages only the sessions it started`,
          })

        return id
      })

    const linkProject = (method: "session.link" | "session.unlink", spec: EdgeSpec) =>
      Effect.gen(function* () {
        const c = yield* Caller

        if (Predicate.isTagged(c, "Tcp")) {
          const refs = spec.type === "directed" ? [...spec.from, ...spec.to] : spec.sessions

          if (refs.length === 0)
            return yield* new Forbidden({ method, message: `${method} needs at least one session` })
          const candidates = refs.filter((r) => r.machine === undefined)

          for (const candidate of candidates) {
            const resolved = yield* sessionStore
              .resolveSession(candidate.sessionId)
              .pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(undefined)))

            if (resolved !== undefined) {
              const identity = yield* sessionStore.sessionIdentity(resolved)

              if (identity !== undefined) return identity.projectId
            }
          }

          const first = candidates[0] ?? refs[0]!

          return yield* new SessionNotFound({ sessionId: first.sessionId, message: `no session ${first.sessionId}` })
        }

        return (yield* scope(method)).id
      })

    return handlers
      .handle("session.list", ({ query: { stopped, allProjects, issueId: issue, limit, cursor } }) =>
        Effect.gen(function* () {
          const page = yield* pageRequest({ limit, cursor })
          const reached = yield* listScope(allProjects)

          if (issue !== undefined) {
            const project = yield* readProject("session.list")

            const { projectId, sessions } =
              project === undefined ? yield* issueStore.anywhere(issue) : yield* issueStore.get(project.id, issue)

            const named = new Set(sessions)

            const away = yield* remoteService.list(
              issueScope(reached, projectId),
              true,
              { limit: page.limit, cursor },
              sessions,
            )

            return {
              ...pageReply(
                Listing.mergedPage(
                  [
                    ...(yield* listing.onIssue(projectId, sessions, page)),
                    ...Listing.afterAnchor(
                      away.sessions.filter((session) => named.has(session.sessionId)),
                      page.after,
                    ),
                  ],
                  [],
                  page.limit,
                ),
              ),
              machines: [],
            }
          }

          const away = yield* remoteService.list(reached, stopped, { limit: page.limit, cursor })

          const local = yield* listing.listed(reached, stopped === true, false, page)

          return {
            ...pageReply(Listing.mergedPage([...local, ...away.sessions], away.ends, page.limit)),
            machines: away.machines,
          }
        }),
      )
      .handle("session.get", ({ params: { sessionId: id } }) =>
        Effect.gen(function* () {
          const resolved = yield* sessionStore.resolveSession(id, (yield* reach("session.get")).scope)

          return yield* sessions.result(resolved)
        }),
      )
      .handle("session.status", () => Effect.flatMap(listScope(undefined), listing.statuses))
      .handle("session.read", ({ params: { sessionId: id }, query: { lines } }) =>
        managed("session.read", id).pipe(
          Effect.flatMap((resolved) => sessions.read(resolved, lines ?? 30)),
          Effect.map((text) => ({ text })),
        ),
      )
      .handle("session.run", ({ payload: input }) =>
        Effect.gen(function* () {
          const c = yield* Caller

          if (!Predicate.isTagged(c, "Session")) return yield* new NoCallingSession({})

          if (input.splitSessionId !== undefined && input.runtimeSessionId !== undefined)
            return yield* new Forbidden({
              method: "session.run",
              message: "--split does not go with --session: the pane opens in that session's runtime session",
            })

          const project = yield* scope("session.run")

          const ran = yield* route.run(
            input,
            { sessionId: c.sessionId, projectId: project.id, directory: project.directory },
            yield* actor,
          )

          return { ...ran, sessionId: SessionId.make(ran.sessionId) }
        }),
      )
      .handle("session.launch", ({ payload: input }) =>
        Effect.gen(function* () {
          const caller = yield* Caller
          const project = yield* scope("session.launch")

          const at =
            input.callerEnv !== undefined || input.runtimeSessionId !== undefined
              ? yield* machineFromCaller("session.launch", {
                  callerEnv: input.callerEnv ?? {},
                  runtime: input.runtime,
                  runtimeSessionId: input.runtimeSessionId,
                })
              : { id: "local" }

          const launched = yield* sessionLaunch.launch({
            projectId: project.id,
            root: project.directory,
            at,
            sessionId: input.sessionId,
            harnessSession: input.harnessSession ?? "new",
            harness: input.harness,
            provider: input.provider,
            model: input.model,
            focus: Predicate.isTagged(caller, "Tcp") ? false : (input.focus ?? true),
            runtime: input.runtime,
            agent: input.agent,
          })

          return {
            ...launched,
            sessionId: SessionId.make(launched.sessionId),
            projectId: ProjectId.make(launched.projectId),
          }
        }).pipe(
          Effect.catchTag("SessionRunning", (e) =>
            Effect.fail(
              new Forbidden({
                method: "session.launch",
                message: `session ${e.sessionId} (${e.harness}) is still running in ${e.location}; exit it there first, or run vibest --resume ${e.sessionId} on an interactive terminal to move it here`,
              }),
            ),
          ),
        ),
      )
      .handle(
        "session.attach",
        ({ payload: { callerEnv, runtime, sessionId, harnessSession = "new", detach, agent } }) =>
          Effect.gen(function* () {
            const project = yield* scope("session.attach")
            const specs = yield* runtimes.callers
            const env = filterCallerEnv(specs, callerEnv)
            const hits = yield* specHits(specs, env, runtime, detach).pipe(Effect.orDie)
            const place = attachPlace({ runtime, hits, loaded: specs.map((spec) => spec.id), detach })

            if (place.type === "undetected") return yield* new NoRuntime({ message: place.message })

            if (place.type === "refused") return yield* new SessionLaunchFailed({ message: place.message })

            if (place.type === "terminal") {
              const spec = specs.find((item) => item.id === place.runtime)

              if (spec?.ready !== undefined && !(yield* spec.ready(env).pipe(Effect.orDie)))
                return yield* new SessionLaunchFailed({
                  message: spec.missing ?? `this ${spec.name ?? place.runtime} place could not be named`,
                })
            }

            if (agent !== undefined) yield* sessionLaunch.checkAgent(project.id, sessionId, harnessSession, agent)

            const running = yield* sessionLaunch.running(
              project.id,
              place.type === "terminal" ? place.terminal : undefined,
              sessionId,
              harnessSession,
            )

            return { projectId: ProjectId.make(project.id), directory: project.directory, place, running }
          }),
      )
      .handle(
        "session.claim",
        ({ payload: { sessionId, harness, agent, harnessSession = "new", terminal, runtime, provider, model, pid } }) =>
          Effect.gen(function* () {
            const { id, directory } = yield* scope("session.claim")

            const claimed = yield* sessionLaunch.claim({
              projectId: id,
              directory,
              sessionId,
              harness,
              agent,
              harnessSession,
              terminal,
              runtime,
              provider,
              model,
              pid,
            })

            return {
              ...claimed,
              sessionId: SessionId.make(claimed.sessionId),
              projectId: ProjectId.make(claimed.projectId),
            }
          }).pipe(
            Effect.catchTag("SessionRunning", (e) =>
              Effect.fail(
                new Forbidden({
                  method: "session.claim",
                  message: `session ${e.sessionId} (${e.harness}) is still running in ${e.location}; move it here, or run vibest to start a new session`,
                }),
              ),
            ),
          ),
      )
      .handle("session.send", ({ params: { sessionId: id }, payload }) => {
        const p = { ...payload, text: secrets.redact(payload.text) }

        const deliver = (input: string, delivery: Delivery) =>
          Effect.gen(function* () {
            const caller = yield* Caller

            if (Predicate.isTagged(caller, "Session"))
              return yield* sessions
                .admit(caller, input, p.text, p.requestId, delivery)
                .pipe(
                  Effect.catchTag("SendRefused", (e) =>
                    Effect.fail(new Forbidden({ method: "session.send", message: e.message })),
                  ),
                )
            const { c, scope } = yield* reach("session.send")

            const target = yield* sessionStore
              .resolveSession(input, scope)
              .pipe(
                Effect.catchTag("SessionNotFound", (err) =>
                  scope === undefined
                    ? Effect.fail(err)
                    : scope.session !== undefined
                      ? linkedMatch(scope, input, err)
                      : p.actor !== undefined
                        ? sessionStore.resolveSession(input)
                        : Effect.fail(err),
                ),
              )

            if (
              c === undefined &&
              scope !== undefined &&
              !(yield* startedByRemote(scope, target, true)) &&
              !(yield* linkedFrom(scope, target))
            )
              return yield* new Forbidden({
                method: "session.send",
                message: `${target} was not started by the session that called, it did not start it, and no link leads from it to ${target}; link them with vibest session link`,
              })
            const queued = yield* sessions.send(target, p.text, yield* actorOf(caller, p.actor), p.requestId, delivery)

            return { sessionId: SessionId.make(target), queued }
          })

        return p.delivery === "steer"
          ? Effect.gen(function* () {
              const steered = yield* managed("session.interrupt", id)
              const running = yield* sessionStore.openExecution(steered)
              const sent = yield* deliver(steered, running === undefined ? "queue" : "steer")

              if (sent.queued === true && sent.sessionId === steered && running !== undefined)
                yield* sessions.interrupt(steered, running, yield* actor)

              return { sessionId: SessionId.make(sent.sessionId) }
            })
          : deliver(id, "queue").pipe(Effect.map((sent) => ({ sessionId: SessionId.make(sent.sessionId) })))
      })
      .handle("session.interrupt", ({ params: { sessionId: id } }) =>
        managed("session.interrupt", id).pipe(
          Effect.flatMap((resolved) =>
            Effect.flatMap(actor, (acting) => sessions.interrupt(resolved, undefined, acting)).pipe(
              Effect.map((out) => ({ sessionId: resolved, ...out })),
            ),
          ),
        ),
      )
      .handle("session.stop", ({ params: { sessionId: id } }) =>
        managed("session.stop", id).pipe(
          Effect.flatMap((resolved) =>
            Effect.gen(function* () {
              const { message } = yield* sessions.stop(resolved, yield* actor)

              return { sessionId: resolved, message }
            }),
          ),
        ),
      )
      .handle("session.handoff", ({ params: { sessionId: id }, payload }) =>
        managed("session.handoff", id).pipe(
          Effect.flatMap((resolved) => Effect.flatMap(actor, (acting) => sessions.handoff(resolved, payload, acting))),
          Effect.map(({ sessionId, message }) => ({ sessionId: SessionId.make(sessionId), message })),
        ),
      )
      .handle("session.archive", ({ params: { sessionId: id }, payload: { keepWorktree } }) =>
        managed("session.archive", id).pipe(
          Effect.flatMap((resolved) =>
            Effect.flatMap(actor, (acting) => sessions.archive(resolved, { keepWorktree, actor: acting })).pipe(
              Effect.catchTag("RuntimeError", (e) =>
                e.code === "unreachable"
                  ? Effect.fail(new RuntimeUnreachable({ sessionId: resolved, message: e.message }))
                  : Effect.die(e),
              ),
            ),
          ),
        ),
      )
      .handle("session.link", ({ payload: { spec } }) =>
        linkProject("session.link", spec).pipe(
          Effect.flatMap((projectId) =>
            Effect.flatMap(actor, (acting) => edges.change(projectId, spec, "link", acting)),
          ),
          Effect.catchTag("LinkRefused", (e) =>
            Effect.fail(new Forbidden({ method: "session.link", message: e.message })),
          ),
        ),
      )
      .handle("session.unlink", ({ payload: { spec } }) =>
        linkProject("session.unlink", spec).pipe(
          Effect.flatMap((projectId) =>
            Effect.flatMap(actor, (acting) => edges.change(projectId, spec, "unlink", acting)),
          ),
          Effect.catchTag("LinkRefused", (e) =>
            Effect.fail(new Forbidden({ method: "session.unlink", message: e.message })),
          ),
        ),
      )
      .handle("session.seen", ({ params: { sessionId: id }, payload: { finishedTurns } }) =>
        Effect.gen(function* () {
          const { scope: remote } = yield* reach("session.seen")

          if (remote?.session !== undefined)
            yield* sessionStore
              .resolveSession(id, remote)
              .pipe(
                Effect.catchTag("AmbiguousSession", (e) =>
                  Effect.fail(new SessionNotFound({ sessionId: id, message: e.message })),
                ),
              )
          else yield* sessionInOwnProject("session.seen", id)

          return yield* sessions.seen(id, finishedTurns)
        }),
      )
      .handle("experimental.session.log", ({ params: { sessionId: id }, query: { after, limit } }) =>
        Effect.gen(function* () {
          const { scope: remote } = yield* reach("experimental.session.log")

          const resolved = yield* sessionStore
            .resolveSession(id, remote?.session === undefined ? undefined : remote)
            .pipe(
              Effect.catchTag("AmbiguousSession", (e) =>
                Effect.fail(new SessionNotFound({ sessionId: id, message: e.message })),
              ),
            )

          yield* sessionInOwnProject("experimental.session.log", resolved)
          const { events, more } = yield* bus.logPage(resolved, after ?? 0, limit ?? DEFAULT_LIMIT)
          const last = events.at(-1)

          return {
            data: events.map(({ id: eventId, type, created, durable, data }) => ({
              eventId,
              type,
              createdAt: created,
              durable,
              data,
            })),
            cursor: more && last !== undefined ? { next: String(last.durable.seq) } : {},
          }
        }),
      )
  }),
)
