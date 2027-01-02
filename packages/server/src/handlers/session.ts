import { Bus } from "@vibest/core/bus"
import { attachPlace, filterCallerEnv, specHits } from "@vibest/core/caller"
import { harnessIdOf } from "@vibest/core/database/rows"
import { Route } from "@vibest/core/dispatch/route"
import { Edges } from "@vibest/core/environment/edges"
import { Environments } from "@vibest/core/environment/environments"
import { Remote } from "@vibest/core/environment/remote"
import { Harnesses, pulls } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { RESEND_REQUEST } from "@vibest/core/inbox/sql"
import { RemoteStore, type RemoteScope } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { SessionNotFound, Session } from "@vibest/core/session"
import { SessionChat } from "@vibest/core/session/chat"
import { SessionLaunch } from "@vibest/core/session/entry"
import { SessionRequests } from "@vibest/core/session/requests"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { DEFAULT_LIMIT, pageReply, pageRequest, InvalidCursor, sessionTie } from "@vibest/schema/page"
import {
  AmbiguousSession,
  type Delivery,
  type EdgeSpec,
  FilesTooLarge,
  SEND_FILES_LIMIT,
  type SendInput,
  SessionLaunchFailed,
  NoCallingSession,
  NoRuntime,
  RuntimeUnreachable,
} from "@vibest/schema/session"
import { Clock, Effect, Option, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import * as CallerChecks from "./caller.ts"
import { callingSession } from "./caller.ts"
import type { MethodOf } from "./caller.ts"
import { PERSONS_CHAT, PersonSession } from "./person-session.ts"
import { Routing } from "./remote.ts"

const LOOKED = {
  why: "says that the user looked at a session, so only the user may call it",
  actionBy: "user",
} as const

const PERSONS_ANSWER = {
  why: "shows and answers what the harness asks the person, so only the user may call it",
  actionBy: "user",
} as const

const PERSONS_MESSAGES = {
  why: "shows and changes what waits for the person's agent, so only the user may call it",
  actionBy: "user",
} as const

const PERSONS_FILES = {
  why: "takes files only from the person: name the paths in the text",
  actionBy: "caller",
} as const

export const SessionHandler = HttpApiBuilder.group(VibestApi, "server.session", (handlers) =>
  Effect.gen(function* () {
    const {
      callProject,
      project: scope,
      folderForNewSession,
      runtimeFromCaller,
      actor,
      actorOf,
      sessionInOwnProject,
      userOnly,
    } = yield* CallerChecks.Service

    const { reach, listScope } = yield* Routing
    const secrets = yield* Secret.Service

    const userPrompt = (method: "session.launch" | "session.claim", prompt: string | undefined) =>
      prompt === undefined
        ? Effect.succeed(undefined)
        : Effect.flatMap(Caller, (c) =>
            callingSession(c) === undefined
              ? Effect.succeed(secrets.redact(prompt))
              : Effect.fail(
                  new Forbidden({
                    method,
                    message: `${method} takes a prompt only from the user; an agent starts work with vibest run and messages a session with vibest send`,
                  }),
                ),
          )

    const checkFiles = (
      method: "session.launch" | "session.send" | "experimental.session.command",
      files: SendInput["files"],
    ) =>
      Effect.gen(function* () {
        if (files === undefined) return
        yield* userOnly(method, PERSONS_FILES)
        const size = files.reduce((sum, { content }) => sum + content.length, 0)

        if (size > SEND_FILES_LIMIT) return yield* new FilesTooLarge({ size, limit: SEND_FILES_LIMIT })
      })

    const listing = yield* Listing.Service
    const sessions = yield* Session.Service
    const sessionLaunch = yield* SessionLaunch.Service
    const sessionStore = yield* SessionStore.Service
    const runtimes = yield* Runtimes.Service
    const harnesses = yield* Harnesses.Service
    const environments = yield* Environments.Service
    const remoteService = yield* Remote.Service
    const bus = yield* Bus.Service
    const route = yield* Route.Service
    const edges = yield* Edges.Service
    const self = yield* Identity.Service
    const remoteStore = yield* RemoteStore.Service
    const transcript = yield* Transcript.Service
    const requests = yield* SessionRequests.Service
    const sends = yield* Sends.Service
    const chat = yield* SessionChat.Service

    const { find: personSession } = yield* PersonSession.Service

    const unsteerable = Effect.fnUntraced(function* (id: SessionId) {
      const session = yield* sessionStore.getSession(id)

      return session === undefined || pulls(harnesses.find(harnessIdOf(session)))
        ? undefined
        : yield* sessionStore.openExecution(id)
    })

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

    const linkedTargets = (scope: RemoteScope) =>
      scope.session === undefined ? Effect.succeed([]) : sessionStore.linkedFromPeer(scope.remote, scope.session)

    const linkedFrom = (scope: RemoteScope, target: string) =>
      Effect.map(linkedTargets(scope), (targets) => targets.includes(target))

    const linkedMatch = (scope: RemoteScope, input: string, missing: SessionNotFound) =>
      Effect.gen(function* () {
        const matches = (yield* linkedTargets(scope)).filter((id) => id.startsWith(input))

        if (matches.length > 1) return yield* new AmbiguousSession({ prefix: input, matches })

        return matches.length === 1 ? SessionId.make(matches[0]!) : yield* missing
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

        if (!session) return yield* new SessionNotFound({ sessionId: id, message: `No session ${id} here` })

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
          const candidates = refs.filter((r) => r.environmentId === self.id)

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

          return yield* new SessionNotFound({
            sessionId: first.sessionId,
            message: `No session ${first.sessionId} here`,
          })
        }

        return (yield* scope(method)).id
      })

    return handlers
      .handle("session.list", ({ query: { stopped, archived, allProjects, limit, cursor } }) =>
        Effect.gen(function* () {
          const page = yield* pageRequest({ limit, cursor })

          if (cursor !== undefined && sessionTie(page.after) === undefined) return yield* new InvalidCursor({ cursor })
          const project = yield* callProject
          const reached = yield* listScope(allProjects === true ? undefined : project)

          const filter = { stopped, archived }
          const away = yield* remoteService.list(reached, filter, { limit: page.limit, cursor })
          const local = yield* listing.listed(reached, filter, page)

          return {
            ...pageReply(Listing.mergedPage([...local, ...away.sessions], away.ends, page.limit)),
            environments: away.environments,
          }
        }),
      )
      .handle("session.get", ({ params: { sessionId: id } }) =>
        Effect.gen(function* () {
          const resolved = yield* sessionStore.resolveSession(id, (yield* reach("session.get")).scope)

          return yield* sessions.result(resolved)
        }),
      )
      .handle("session.status", () => callProject.pipe(Effect.flatMap(listScope), Effect.flatMap(listing.statuses)))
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
              message: "--split does not go with --runtime-session: the pane opens beside the one it splits",
            })

          const project = yield* scope("session.run")

          return yield* route.run(
            input,
            { sessionId: c.sessionId, projectId: project.id, directory: project.directory },
            yield* actor,
          )
        }),
      )
      .handle("session.launch", ({ payload: input }) =>
        Effect.gen(function* () {
          const prompt = yield* userPrompt("session.launch", input.prompt)
          yield* checkFiles("session.launch", input.files)
          const caller = yield* Caller
          const project = yield* scope("session.launch")

          const at =
            input.callerEnv !== undefined || input.runtimeSessionId !== undefined
              ? yield* runtimeFromCaller("session.launch", {
                  callerEnv: input.callerEnv ?? {},
                  runtime: input.runtime,
                  runtimeSessionId: input.runtimeSessionId,
                })
              : {}

          return yield* sessionLaunch.launch({
            projectId: project.id,
            root: project.directory,
            newSessionDirectory: yield* folderForNewSession(project.directory),
            runtimeTarget: at.target,
            sessionId: input.sessionId,
            harnessSession: input.harnessSession ?? "new",
            harness: input.harness,
            provider: input.provider,
            model: input.model,
            focus: Predicate.isTagged(caller, "Tcp") ? false : (input.focus ?? true),
            runtime: input.runtime,
            agent: input.agent,
            title: input.title,
            prompt,
            files: input.files,
          })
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

            return { projectId: project.id, directory: project.directory, place, running }
          }),
      )
      .handle(
        "session.claim",
        ({
          payload: {
            sessionId,
            harness,
            agent,
            harnessSession = "new",
            terminal,
            runtime,
            provider,
            model,
            pid,
            prompt,
          },
        }) =>
          Effect.gen(function* () {
            const redacted = yield* userPrompt("session.claim", prompt)
            const { id, directory } = yield* scope("session.claim")

            return yield* sessionLaunch.claim({
              projectId: id,
              root: directory,
              newSessionDirectory: yield* folderForNewSession(directory),
              sessionId,
              harness,
              agent,
              harnessSession,
              terminal,
              runtime,
              provider,
              model,
              pid,
              prompt: redacted,
            })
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
      .handle("session.send", ({ params: { sessionId: id }, payload, headers }) => {
        const p = { ...payload, text: secrets.redact(payload.text) }

        const remoteId = headers[ENVIRONMENT_ID_HEADER]

        const checked = checkFiles("session.send", p.files)

        if (remoteId !== undefined)
          return Effect.gen(function* () {
            yield* checked
            const caller = yield* Caller

            if (!Predicate.isTagged(caller, "Session"))
              return yield* new Forbidden({
                method: "session.send",
                message: "Only a local session can send on its own behalf",
              })

            if (p.delivery === "steer" || (yield* sessionStore.originRemote(caller.sessionId)) !== remoteId) {
              const sender = yield* remoteStore.sessionActorOf(caller.sessionId)

              return yield* environments.ask(remoteId, "session.send", (link) =>
                link.send(id, { ...p, actor: sender }, caller),
              )
            }

            const sent = yield* remoteStore.sendToLinkedRemote(caller.sessionId, remoteId, id, p.text, p.requestId)

            if (sent === undefined || sent === "unknown")
              return yield* new SessionNotFound({ sessionId: id, message: `No linked session ${id} on ${remoteId}` })

            if ("ambiguous" in sent) return yield* new AmbiguousSession({ prefix: id, matches: sent.ambiguous })

            return { environmentId: remoteId, sessionId: sent.sent }
          })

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

            if (
              scope !== undefined &&
              scope.session === undefined &&
              p.actor !== undefined &&
              !(yield* remoteStore.sentToPeer(input, scope.remote, p.actor.sessionId))
            )
              return yield* new Forbidden({
                method: "session.send",
                message: "No pending message matches the peer's delivery failure",
              })

            const target = yield* sessionStore
              .resolveSession(input, scope)
              .pipe(
                Effect.catchTag("SessionNotFound", (err) =>
                  scope?.session === undefined ? Effect.fail(err) : linkedMatch(scope, input, err),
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
            const sender = yield* actorOf(caller, p.actor)
            const queued = yield* sessions.send(target, p.text, sender, p.requestId, delivery, undefined, p.files)

            return { sessionId: target, queued }
          })

        const sent =
          p.delivery === "steer"
            ? Effect.gen(function* () {
                const target = yield* sessionStore.resolveSession(id).pipe(Effect.option)
                const running = Option.isSome(target) ? yield* unsteerable(target.value) : undefined

                if (running === undefined) return yield* deliver(id, "steer")
                const steered = yield* managed("session.interrupt", id)
                const queued = yield* deliver(steered, "steer")

                if (queued.queued === true && queued.sessionId === steered) {
                  const { message } = yield* sessions.interrupt(steered, running, yield* actor)

                  if ((yield* sessionStore.openExecution(steered)) === running) return { ...queued, message }
                }

                return queued
              })
            : deliver(id, "queue")

        return checked.pipe(
          Effect.andThen(sent),
          Effect.map((sent) => ({
            environmentId: "environmentId" in sent ? sent.environmentId : self.id,
            sessionId: sent.sessionId,
            ...("message" in sent && sent.message !== undefined && { message: sent.message }),
          })),
        )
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
          Effect.map(({ sessionId, message }) => ({ sessionId, message })),
        ),
      )
      .handle("session.archive", ({ params: { sessionId: id }, payload: { keepWorktree, yes } }) =>
        managed("session.archive", id).pipe(
          Effect.flatMap((resolved) =>
            Effect.flatMap(actor, (acting) => sessions.archive(resolved, { keepWorktree, yes, actor: acting })).pipe(
              Effect.catchTag("RuntimeError", (e) =>
                e.code === "unreachable"
                  ? Effect.fail(new RuntimeUnreachable({ sessionId: resolved, message: e.message }))
                  : Effect.die(e),
              ),
            ),
          ),
        ),
      )
      .handle("session.markSeen", ({ params: { sessionId: id } }) =>
        Effect.gen(function* () {
          yield* userOnly("session.markSeen", LOOKED)
          const resolved = yield* sessionStore.resolveSession(id)
          yield* sessionStore.markSeen(resolved)

          return { sessionId: resolved }
        }),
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
      .handle("experimental.session.message.list", ({ params: { sessionId: id }, query: { limit, cursor } }) =>
        personSession("experimental.session.message.list", id).pipe(
          Effect.flatMap((resolved) => transcript.list(resolved, { limit: limit ?? DEFAULT_LIMIT, cursor })),
        ),
      )
      .handle("experimental.session.message.get", ({ params: { sessionId: id, messageId }, query: { part } }) =>
        personSession("experimental.session.message.get", id).pipe(
          Effect.flatMap((resolved) => transcript.get(resolved, messageId, part)),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("experimental.session.inbox.list", ({ params: { sessionId: id } }) =>
        personSession("experimental.session.inbox.list", id, PERSONS_MESSAGES).pipe(
          Effect.flatMap(sends.waiting),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("experimental.session.inbox.update", ({ params: { sessionId: id, inboxId }, payload: { delivery } }) =>
        Effect.gen(function* () {
          const resolved = yield* personSession("experimental.session.inbox.update", id, PERSONS_MESSAGES)
          yield* sends.update(resolved, inboxId, delivery)
          const running = delivery === "steer" ? yield* unsteerable(resolved) : undefined

          if (running !== undefined)
            yield* sessions.interrupt(resolved, running, yield* actor).pipe(Effect.ignore({ log: true }))
        }),
      )
      .handle("experimental.session.inbox.cancel", ({ params: { sessionId: id, inboxId } }) =>
        personSession("experimental.session.inbox.cancel", id, PERSONS_MESSAGES).pipe(
          Effect.flatMap((resolved) => sends.cancel(resolved, inboxId)),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("experimental.session.permission.list", ({ params: { sessionId: id } }) =>
        personSession("experimental.session.permission.list", id, PERSONS_ANSWER).pipe(
          Effect.flatMap(requests.permissions),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("experimental.session.permission.reply", ({ params: { sessionId: id, requestId }, payload }) =>
        personSession("experimental.session.permission.reply", id, PERSONS_ANSWER).pipe(
          Effect.flatMap((resolved) => requests.decide(resolved, requestId, payload)),
        ),
      )
      .handle("experimental.session.form.list", ({ params: { sessionId: id } }) =>
        personSession("experimental.session.form.list", id, PERSONS_ANSWER).pipe(
          Effect.flatMap(requests.forms),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("experimental.session.form.reply", ({ params: { sessionId: id, formId }, payload: { answer } }) =>
        personSession("experimental.session.form.reply", id, PERSONS_ANSWER).pipe(
          Effect.flatMap((resolved) => requests.fill(resolved, formId, answer)),
        ),
      )
      .handle("experimental.session.form.cancel", ({ params: { sessionId: id, formId }, query: { message } }) =>
        personSession("experimental.session.form.cancel", id, PERSONS_ANSWER).pipe(
          Effect.flatMap((resolved) => requests.cancel(resolved, formId, message)),
        ),
      )
      .handle("experimental.session.message.resend", ({ params: { sessionId: id, messageId }, payload: { text } }) =>
        Effect.gen(function* () {
          const resolved = yield* personSession("experimental.session.message.resend", id, PERSONS_CHAT)
          const turn = yield* chat.rewind(resolved, messageId)
          const request = `${RESEND_REQUEST}${turn ?? ""}:${yield* Clock.currentTimeMillis}`
          yield* sends.send(resolved, text, undefined, request).pipe(Effect.catchTag("RequestConflict", Effect.die))
        }),
      )
      .handle("experimental.session.switchModel", ({ params: { sessionId: id }, payload }) =>
        personSession("experimental.session.switchModel", id, PERSONS_CHAT).pipe(
          Effect.flatMap((resolved) => chat.switchModel(resolved, payload)),
        ),
      )
      .handle("experimental.session.command", ({ params: { sessionId: id }, payload }) =>
        Effect.gen(function* () {
          const resolved = yield* personSession("experimental.session.command", id, PERSONS_CHAT)
          yield* checkFiles("experimental.session.command", payload.files)
          yield* sends.command(resolved, { ...payload, text: secrets.redact(payload.text) })
        }),
      )
      .handle("experimental.session.contextUsage", ({ params: { sessionId: id } }) =>
        personSession("experimental.session.contextUsage", id, PERSONS_CHAT).pipe(
          Effect.flatMap(chat.usage),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("experimental.session.log", ({ params: { sessionId: id }, query: { after, limit } }) =>
        Effect.gen(function* () {
          const resolved = yield* sessionStore
            .resolveSession(id, (yield* reach("experimental.session.log")).scope)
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
