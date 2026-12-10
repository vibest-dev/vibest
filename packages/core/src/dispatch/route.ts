import { Forbidden } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import { parseAddress } from "@vibest/schema/id"
import { MachineFailed } from "@vibest/schema/machine"
import type { Session as SessionSchema } from "@vibest/schema/session"
import type { SessionRef } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { callerTarget, filterCallerEnv } from "../caller.ts"
import { Identity } from "../identity.ts"
import { IssueStore } from "../issue/store.ts"
import { Edges } from "../machine/edges.ts"
import { Machines } from "../machine/machines.ts"
import { Remote } from "../machine/remote.ts"
import { Plugins } from "../plugin.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { defaultSessionName, Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"

export * as Route from "./route.ts"

export interface Parent {
  readonly sessionId: string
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
  const machines = yield* Machines.Service
  const remote = yield* Remote.Service
  const edges = yield* Edges.Service
  const secrets = yield* Secret.Service
  const self = yield* Identity.Service

  const endpoints = (projectId: string, input: SessionSchema.RunInput) =>
    Effect.gen(function* () {
      const resolve = (ref: SessionRef) => edges.resolve(projectId, ref)

      return {
        from: yield* Effect.forEach(input.from ?? [], resolve),
        to: yield* Effect.forEach(input.to ?? [], resolve),
        with: yield* Effect.forEach(input.with ?? [], resolve),
      }
    })

  const away = Effect.fn("Route.away")(function* (
    machineName: string,
    input: SessionSchema.RunInput,
    parent: Parent,
    actor: Actor,
  ) {
    const machine = yield* machines.known(machineName)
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
      machineName,
      { ...input, agent },
      { project: parent.projectId, session: parent.sessionId },
    )

    const id = parseAddress(ran.sessionId).id

    yield* sessionStore.linkSessions([{ from: parent.sessionId, to: id, machineId: machine.machineId }])
    yield* edges.linkRun({ local: false, machine: machineName, id, remoteId: machine.machineId }, ends, actor)

    if (bound !== undefined)
      yield* issueStore
        .update(parent.projectId, bound.issueId, { addSessions: [ran.sessionId] }, actor)
        .pipe(Effect.orDie)

    return ran
  })

  const here = Effect.fn("Route.here")(function* (input: SessionSchema.RunInput, parent: Parent, actor: Actor) {
    if (input.projectId !== undefined)
      return yield* new MachineFailed({
        message: "--project names a project of another machine; give --machine too",
      })

    const ends = yield* endpoints(parent.projectId, input)
    const all = [...ends.from, ...ends.to, ...ends.with]
    const anyRemoteLink = all.some((ep) => !ep.local)
    const specs = yield* runtimes.callers
    const at = callerTarget(specs, filterCallerEnv(specs, input.callerEnv), input.runtime, input.runtimeSessionId)

    if ("refused" in at) return yield* refused(at.refused)

    const ran = yield* sessions.run({
      machine: { id: "local", ...at },
      root: parent.directory,
      projectId: parent.projectId,
      name: input.title ?? defaultSessionName(input.prompt),
      prompt: input.prompt,
      harness: input.harness,
      provider: input.provider,
      model: input.model,
      env: input.env,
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
          from: ends.from.map((ep) => ep.id),
          to: ends.to.map((ep) => ep.id),
          with: ends.with.map((ep) => ep.id),
        }),
    })

    if (anyRemoteLink) yield* edges.linkRun({ local: true, id: ran.sessionId, remoteId: self.id }, ends, actor)

    return { sessionId: ran.sessionId }
  })

  return {
    run: Effect.fn("Route.run")(
      function* (input: SessionSchema.RunInput, parent: Parent, actor: Actor) {
        const redacted = { ...input, prompt: secrets.redact(input.prompt) }

        return redacted.machine === undefined
          ? yield* here(redacted, parent, actor)
          : yield* away(redacted.machine, redacted, parent, actor)
      },
      Effect.catchTag("LinkRefused", (e) => Effect.fail(refused(e.message))),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Route") {}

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
    Machines.node,
    Remote.node,
    Edges.node,
    Secret.node,
    Identity.node,
  ],
})
