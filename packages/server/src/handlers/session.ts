import { Bus } from "@vibest/core/bus"
import { attachPlace, filterCallerEnv, specHits } from "@vibest/core/caller"
import { resolveLiveTarget } from "@vibest/core/dispatch/dispatch"
import { Identity } from "@vibest/core/identity"
import { IssueStore } from "@vibest/core/issue/store"
import { Plugins } from "@vibest/core/plugin"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { defaultSessionName, SessionNotFound, Session } from "@vibest/core/session"
import { SessionLaunch } from "@vibest/core/session/entry"
import { dedupePairs, expandEdgeSpec } from "@vibest/core/session/sql-edges"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { type EndpointNotFound, Forbidden, type Unknown, type UnsupportedMediaType } from "@vibest/protocol/errors"
import type { RemoteEdge } from "@vibest/protocol/groups/remote"
import { Caller, UserCaller } from "@vibest/protocol/middleware"
import type { EdgeSpec } from "@vibest/protocol/schemas"
import { parseAddress, SessionPrefix } from "@vibest/schema/id"
import {
  MachineFailed,
  type MachineIncompatible,
  type MachineUnavailable,
  MachineNotFound,
} from "@vibest/schema/machine"
import { DEFAULT_LIMIT, pageReply, pageRequest } from "@vibest/schema/page"
import { ProjectNotFound } from "@vibest/schema/project"
import {
  AmbiguousSession,
  type Delivery,
  SessionLaunchFailed,
  NoCallingSession,
  RuntimeUnreachable,
} from "@vibest/schema/session"
import type { SessionRef } from "@vibest/schema/terminal"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import { Machines } from "../machine/machines.ts"
import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"
import type { MethodOf } from "./caller.ts"
import { Routing } from "./remote.ts"

const rootAgent = (id: string | undefined, named: boolean | undefined) => ({ id, named: named === true })

type ResolvedEndpoint =
  | { readonly local: true; readonly id: string; readonly remoteId: string }
  | { readonly local: false; readonly machine: string; readonly id: string; readonly remoteId: string }

const endpointKey = (ep: ResolvedEndpoint) => (ep.local ? ep.id : `${ep.machine}\0${ep.id}`)

const endpointRef = (ep: ResolvedEndpoint): SessionRef =>
  ep.local ? { sessionId: ep.id } : { sessionId: ep.id, machine: ep.machine }

export const SessionHandler = HttpApiBuilder.group(VibestApi, "server.session", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, readProject, machineFromCaller, userOnly, actor, actorOf } = yield* CallerChecks.Service

    const { reach, listScope } = yield* Routing
    const secrets = yield* Secret.Service
    const listing = yield* Listing.Service
    const sessions = yield* Session.Service
    const sessionLaunch = yield* SessionLaunch.Service
    const sessionStore = yield* SessionStore.Service
    const issueStore = yield* IssueStore.Service
    const plugins = yield* Plugins.Service
    const remoteStore = yield* RemoteStore.Service
    const selfIdentity = yield* Identity.Service
    const machines = yield* Machines.Service
    const runtimes = yield* Runtimes.Service
    const remoteService = yield* Remote.Service
    const bus = yield* Bus.Service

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

    const remoteLiveMatches = (machineName: string, remoteId: string, projectId: string, prefix: string) =>
      remoteService
        .liveSessions(machineName, projectId)
        .pipe(
          Effect.map((rows) =>
            rows
              .filter((s) => s.sessionId.startsWith(prefix))
              .map((s): ResolvedEndpoint => ({ local: false, machine: machineName, id: s.sessionId, remoteId })),
          ),
        )

    const resolveEndpoint = (
      method: string,
      projectId: string,
      given: SessionRef,
    ): Effect.Effect<
      ResolvedEndpoint,
      | Forbidden
      | SessionNotFound
      | AmbiguousSession
      | ProjectNotFound
      | MachineNotFound
      | MachineUnavailable
      | MachineIncompatible
      | Unknown
      | EndpointNotFound
      | UnsupportedMediaType
    > =>
      Effect.gen(function* () {
        const parsed = parseAddress(given.sessionId)

        const ref =
          given.machine === undefined || given.machine === parsed.machine
            ? parsed
            : { machine: given.machine, id: given.sessionId }

        if (ref.machine === undefined) {
          const resolveLocal = resolveLiveTarget(
            sessionStore,
            projectId,
          )(ref.id).pipe(
            Effect.map((id): ResolvedEndpoint => ({ local: true, id, remoteId: selfIdentity.id })),
            Effect.catchTag("LinkRefused", (e) => Effect.fail(new Forbidden({ method, message: e.message }))),
          )

          const machineRows = yield* remoteStore.machines

          if (machineRows.length === 0 || !SessionPrefix.test(ref.id)) return yield* resolveLocal

          const hits = (yield* Effect.forEach(
            machineRows,
            (m) =>
              remoteLiveMatches(m.name, m.machineId, projectId, ref.id).pipe(
                Effect.orElseSucceed((): ReadonlyArray<ResolvedEndpoint> => []),
              ),
            { concurrency: "unbounded" },
          )).flat()

          const localLookup = yield* Effect.result(sessionStore.resolveSession(ref.id))

          const local = CallerChecks.localMatches(localLookup)
          const known = new Set(local)
          const remoteHits = hits.filter((hit) => !known.has(hit.id))

          if (remoteHits.length === 0) return yield* resolveLocal

          return yield* CallerChecks.oneRemoteMatch(ref.id, local, remoteHits, (h) => h.id)
        }

        if (!SessionPrefix.test(ref.id))
          return yield* new SessionNotFound({ sessionId: ref.id, message: `no session ${ref.id} on ${ref.machine}` })
        const machineRow = yield* remoteStore.machineNamed(ref.machine)

        if (machineRow === undefined)
          return yield* MachineNotFound.of({
            machine: ref.machine,
            machines: (yield* remoteStore.machines).map((m) => m.name),
          })

        const matches = yield* remoteLiveMatches(ref.machine, machineRow.machineId, projectId, ref.id)

        if (matches.length === 0)
          return yield* new SessionNotFound({ sessionId: ref.id, message: `no session ${ref.id} on ${ref.machine}` })

        if (matches.length > 1)
          return yield* new AmbiguousSession({
            prefix: ref.id,
            matches: matches.map((s) => s.id),
          })

        return matches[0]!
      })

    const applyEndpointPairs = (
      pairs: ReadonlyArray<readonly [ResolvedEndpoint, ResolvedEndpoint]>,
      mode: "link" | "unlink",
    ) =>
      Effect.gen(function* () {
        const localEdges: Array<RemoteEdge> = []

        const remoteByMachine = new Map<string, Array<RemoteEdge>>()

        const onMachine = (machine: string, edge: RemoteEdge) =>
          remoteByMachine.set(machine, [...(remoteByMachine.get(machine) ?? []), edge])

        for (const [from, to] of pairs) {
          const sameMachine = from.local ? to.local : !to.local && to.machine === from.machine

          if (sameMachine) {
            if (from.local) localEdges.push({ from: from.id, to: to.id })
            else onMachine(from.machine, { from: from.id, to: to.id })
            continue
          }

          if (from.local) localEdges.push({ from: from.id, to: to.id, machineId: to.remoteId })
          else onMachine(from.machine, { from: from.id, to: to.id, machineId: to.remoteId })

          if (to.local) localEdges.push({ from: from.id, to: to.id })
          else onMachine(to.machine, { from: from.id, to: to.id, incoming: true })
        }

        if (localEdges.length > 0)
          yield* mode === "link"
            ? sessionStore.linkSessions(localEdges, yield* actor)
            : sessionStore.unlinkSessions(localEdges, yield* actor)

        for (const [machine, edges] of remoteByMachine)
          yield* mode === "link" ? remoteService.link(machine, edges) : remoteService.unlink(machine, edges)

        return { edges: pairs.map(([from, to]) => ({ from: endpointRef(from), to: endpointRef(to) })) }
      })

    const applyCrossMachineEdges = (
      method: "session.link" | "session.unlink",
      projectId: string,
      spec: EdgeSpec,
      mode: "link" | "unlink",
    ) =>
      expandEdgeSpec(
        spec,
        (ref) => resolveEndpoint(method, projectId, ref),
        endpointKey,
        (message) => Effect.fail(new Forbidden({ method, message })),
      ).pipe(Effect.flatMap((pairs) => applyEndpointPairs(pairs, mode)))

    const linkRunEndpoints = (
      runEp: ResolvedEndpoint,
      fromEndpoints: ReadonlyArray<ResolvedEndpoint>,
      toEndpoints: ReadonlyArray<ResolvedEndpoint>,
      withEndpoints: ReadonlyArray<ResolvedEndpoint>,
    ) => {
      const pairs = dedupePairs(
        [
          ...fromEndpoints.map((from): readonly [ResolvedEndpoint, ResolvedEndpoint] => [from, runEp]),
          ...toEndpoints.map((to): readonly [ResolvedEndpoint, ResolvedEndpoint] => [runEp, to]),
          ...withEndpoints.flatMap((target): ReadonlyArray<readonly [ResolvedEndpoint, ResolvedEndpoint]> => [
            [target, runEp],
            [runEp, target],
          ]),
        ],
        endpointKey,
      )

      return pairs.length > 0 ? applyEndpointPairs(pairs, "link") : Effect.void
    }

    return handlers
      .handle("session.list", ({ query: { stopped, allProjects, issueId: issue, limit, cursor } }) =>
        Effect.gen(function* () {
          const page = yield* pageRequest({ limit, cursor })
          const reached = yield* listScope(allProjects)

          if (issue !== undefined) {
            const away = yield* remoteService.list(reached, true)
            const project = yield* readProject("session.list")

            const { projectId, sessions } =
              project === undefined ? yield* issueStore.anywhere(issue) : yield* issueStore.get(project.id, issue)

            const named = new Set(sessions)

            return {
              ...pageReply(
                Listing.mergedPage(
                  [
                    ...(yield* listing.onIssue(projectId, sessions, page)),
                    ...away.sessions.filter((session) => named.has(session.sessionId)),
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
          const row = yield* sessions.get(resolved)

          const session = Listing.toInfo(
            row,
            (yield* sessionStore.sessionBriefs([resolved])).get(resolved),
            (yield* sessionStore.waitQueue(resolved)).length > 0,
            (yield* issueStore.refsOf([resolved])).get(resolved) ?? [],
          )

          return {
            ...session,
            reply: (yield* sessionStore.latestReply(resolved)) ?? null,
          }
        }),
      )
      .handle("session.read", ({ params: { sessionId: id }, query: { lines } }) =>
        managed("session.read", id).pipe(
          Effect.flatMap((resolved) => sessions.read(resolved, lines ?? 30)),
          Effect.map((text) => ({ text })),
        ),
      )
      .handle("session.run", ({ payload }) =>
        Effect.gen(function* () {
          const input = { ...payload, prompt: secrets.redact(payload.prompt) }
          const c = yield* Caller

          if (!Predicate.isTagged(c, "Session")) return yield* new NoCallingSession({})

          if (input.splitSessionId !== undefined && input.runtimeSessionId !== undefined)
            return yield* new Forbidden({
              method: "session.run",
              message: "--split does not go with --session: the pane opens in that session's runtime session",
            })

          const project = yield* scope("session.run")

          if (input.machine !== undefined) {
            const machine = yield* machines.known(input.machine)
            const resolve = (ref: SessionRef) => resolveEndpoint("session.run", project.id, ref)
            const fromEndpoints = yield* Effect.forEach(input.from ?? [], resolve)
            const toEndpoints = yield* Effect.forEach(input.to ?? [], resolve)
            const withEndpoints = yield* Effect.forEach(input.with ?? [], resolve)
            const bound = input.issueId === undefined ? undefined : yield* issueStore.get(project.id, input.issueId)

            const agent =
              input.agent ??
              (yield* plugins.agent({
                directory: project.directory,
                parentSessionId: c.sessionId,
                prompt: input.prompt,
                files: (input.files ?? []).map((f) => f.name),
                issues: bound && [{ ref: `I-${bound.number}`, title: bound.title }],
              }))

            const ran = yield* remoteService.run(
              input.machine,
              { ...input, agent },
              { project: project.id, session: c.sessionId },
            )

            const runEp: ResolvedEndpoint = {
              local: false,
              machine: input.machine,
              id: parseAddress(ran.sessionId).id,
              remoteId: machine.machineId,
            }

            yield* sessionStore.linkSessions([{ from: c.sessionId, to: runEp.id, machineId: runEp.remoteId }])
            yield* linkRunEndpoints(runEp, fromEndpoints, toEndpoints, withEndpoints)

            if (bound !== undefined)
              yield* issueStore
                .update(project.id, bound.issueId, { addSessions: [ran.sessionId] }, yield* actor)
                .pipe(Effect.orDie)

            return ran
          }

          if (input.projectId !== undefined)
            return yield* new MachineFailed({
              message: "--project names a project of another machine; give --machine too",
            })

          const resolve = (ref: SessionRef) => resolveEndpoint("session.run", project.id, ref)
          const fromEndpoints = yield* Effect.forEach(input.from ?? [], resolve)
          const toEndpoints = yield* Effect.forEach(input.to ?? [], resolve)
          const withEndpoints = yield* Effect.forEach(input.with ?? [], resolve)
          const allEndpoints = [...fromEndpoints, ...toEndpoints, ...withEndpoints]
          const anyRemoteLink = allEndpoints.some((ep) => !ep.local)

          const ran = yield* sessions
            .run({
              machine: yield* machineFromCaller("session.run", input),
              root: project.directory,
              projectId: project.id,
              name: input.title ?? defaultSessionName(input.prompt),
              prompt: input.prompt,
              harness: input.harness,
              provider: input.provider,
              model: input.model,
              env: input.env,
              agent: input.agent,
              worktree:
                input.worktreeSessionId === undefined
                  ? undefined
                  : yield* sessionStore.resolveSession(input.worktreeSessionId),
              split:
                input.splitSessionId === undefined
                  ? undefined
                  : yield* sessionStore.resolveSession(input.splitSessionId),
              runtime: input.runtime,
              parentSessionId: c.sessionId,
              request: input.requestId,
              files: input.files,
              issue: input.issueId,
              ...(allEndpoints.length > 0 &&
                !anyRemoteLink && {
                  from: fromEndpoints.map((ep) => ep.id),
                  to: toEndpoints.map((ep) => ep.id),
                  with: withEndpoints.map((ep) => ep.id),
                }),
            })
            .pipe(
              Effect.catchTag("LinkRefused", (e) =>
                Effect.fail(new Forbidden({ method: "session.run", message: e.message })),
              ),
            )

          if (anyRemoteLink)
            yield* linkRunEndpoints(
              { local: true, id: ran.sessionId, remoteId: selfIdentity.id },
              fromEndpoints,
              toEndpoints,
              withEndpoints,
            )

          const { decisions, trace, ...accepted } = ran

          return { ...accepted, routing: { decisions, trace } }
        }),
      )
      .handle("session.launch", ({ payload: input }) =>
        Effect.gen(function* () {
          const caller = yield* userOnly("session.launch")
          const project = yield* scope("session.launch")

          const at =
            input.callerEnv !== undefined || input.runtimeSessionId !== undefined
              ? yield* machineFromCaller("session.launch", {
                  callerEnv: input.callerEnv ?? {},
                  runtime: input.runtime,
                  runtimeSessionId: input.runtimeSessionId,
                })
              : { id: "local" }

          return yield* sessionLaunch.launch({
            projectId: project.id,
            root: project.directory,
            at,
            sessionId: input.sessionId,
            fresh: input.fresh === true,
            move: input.move === true,
            harness: input.harness,
            provider: input.provider,
            model: input.model,
            focus: Predicate.isTagged(caller, "Tcp") ? false : (input.focus ?? true),
            runtime: input.runtime,
            agent: rootAgent(input.agent, input.agentNamed),
          })
        }).pipe(
          Effect.catchTag("SessionRunning", (e) =>
            Effect.fail(
              new Forbidden({
                method: "session.launch",
                message: `session ${e.sessionId} (${e.harness}) is still running in ${e.place}; exit it there first or pass --fresh`,
              }),
            ),
          ),
        ),
      )
      .handle("session.attach", ({ payload: { callerEnv, runtime, sessionId, fresh, detach, agent, agentNamed } }) =>
        Effect.gen(function* () {
          const project = yield* scope("session.attach")
          const specs = yield* runtimes.callers
          const env = filterCallerEnv(specs, callerEnv)
          const hits = yield* specHits(specs, env, runtime, detach).pipe(Effect.orDie)
          const place = attachPlace({ runtime, hits, loaded: specs.map((spec) => spec.id), detach })

          if (place.type === "refused") return yield* new SessionLaunchFailed({ message: place.message })

          if (place.type === "terminal") {
            const spec = specs.find((item) => item.id === place.runtime)

            if (spec?.ready !== undefined && !(yield* spec.ready(env).pipe(Effect.orDie)))
              return yield* new SessionLaunchFailed({
                message: spec.missing ?? `this ${spec.name ?? place.runtime} place could not be named`,
              })
          }

          if (agent !== undefined || agentNamed === true)
            yield* sessionLaunch.checkAgent(project.id, sessionId, fresh === true, rootAgent(agent, agentNamed))

          const hasRoot = (yield* sessionStore.latestRoot(project.id)) !== undefined

          const running =
            fresh === true
              ? null
              : yield* sessionLaunch.running(
                  project.id,
                  place.type === "terminal" ? place.terminal : undefined,
                  sessionId,
                )

          return { projectId: project.id, directory: project.directory, hasRoot, place, running }
        }),
      )
      .handle(
        "session.claim",
        ({
          payload: { sessionId, harness, agent, agentNamed, fresh, move, terminal, runtime, provider, model, pid },
        }) =>
          Effect.gen(function* () {
            const { id, directory } = yield* scope("session.claim")

            return yield* sessionLaunch.claim({
              projectId: id,
              directory,
              sessionId,
              harness,
              agent: rootAgent(agent, agentNamed),
              fresh,
              move: move === true,
              terminal,
              runtime,
              provider,
              model,
              pid,
            })
          }).pipe(
            Effect.catchTag("SessionRunning", (e) =>
              Effect.fail(
                new Forbidden({
                  method: "session.claim",
                  message: `session ${e.sessionId} (${e.harness}) is still running in ${e.place}; move it here or start a new conversation with --fresh`,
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

            return { sessionId: target, queued }
          })

        return p.delivery === "steer"
          ? Effect.gen(function* () {
              const steered = yield* managed("session.interrupt", id)
              const running = yield* sessionStore.openExecution(steered)
              const sent = yield* deliver(steered, running === undefined ? "queue" : "steer")

              if (sent.queued === true && sent.sessionId === steered && running !== undefined)
                yield* sessions.interrupt(steered, running, yield* actor)

              return { sessionId: sent.sessionId }
            })
          : deliver(id, "queue").pipe(Effect.map((sent) => ({ sessionId: sent.sessionId })))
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
          Effect.map((out) => out ?? null),
        ),
      )
      .handle("session.link", ({ payload: { spec } }) =>
        linkProject("session.link", spec).pipe(
          Effect.flatMap((projectId) => applyCrossMachineEdges("session.link", projectId, spec, "link")),
        ),
      )
      .handle("session.unlink", ({ payload: { spec } }) =>
        linkProject("session.unlink", spec).pipe(
          Effect.flatMap((projectId) => applyCrossMachineEdges("session.unlink", projectId, spec, "unlink")),
        ),
      )
      .handle("session.seen", ({ params: { sessionId: id }, payload: { finishedTurns } }) =>
        UserCaller.use(() => sessions.seen(id, finishedTurns)),
      )
      .handle("experimental.session.log", ({ params: { sessionId: id }, query: { after, limit } }) =>
        Effect.gen(function* () {
          yield* UserCaller

          const resolved = yield* sessionStore
            .resolveSession(id)
            .pipe(
              Effect.catchTag("AmbiguousSession", (e) =>
                Effect.fail(new SessionNotFound({ sessionId: id, message: e.message })),
              ),
            )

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
