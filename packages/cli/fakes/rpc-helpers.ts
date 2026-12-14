import { it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { projectOf } from "@vibest/core/fakes/directory"
import { Project } from "@vibest/core/project"
import { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import * as Server from "@vibest/server/server"
import { Cause, Effect, Exit, Layer, Option, type Scope } from "effect"

import { httpServer } from "../src/vibestd/platform.bun.ts"
import { authed, testLayer } from "./fakes.ts"
import { type TestOptions, type TestServices } from "./session.ts"

const socketServer = Layer.unwrap(Effect.map(Layout, (layout) => httpServer(layout.socket)))

export const served = (options?: TestOptions) =>
  Server.layer.pipe(
    Layer.provide(socketServer),
    Layer.provideMerge(Project.layer),
    Layer.provideMerge(testLayer(options)),
  )

export const servedOnTestLayer = (options?: TestOptions) =>
  Server.layer.pipe(Layer.provide(socketServer), Layer.provideMerge(testLayer(options)))

export const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>,
  options?: TestOptions,
  timeout?: number,
) => it.effect(name, () => program.pipe(Effect.provide(served(options))), timeout)

export const client = Effect.flatMap(Layout, (layout) => connect(layout.socket))

export const asCli = (raw: Effect.Success<typeof client>, directory: string) =>
  Effect.map(projectOf(directory), (projectId) => authed(raw, cliHeaders(projectId)))

export const asSession = (raw: Effect.Success<typeof client>, sessionId: string) =>
  Effect.succeed(authed(raw, sessionHeaders({ sessionId })))

export const asEntry = (raw: Effect.Success<typeof client>, repositoryRoot: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const projectId = yield* projectOf(repositoryRoot)

    const entry =
      (yield* sessionStore.lastOpenedRoot(projectId))?.id ??
      (yield* sessionStore.startRoot(
        projectId,
        "pi",
        {
          runtime: "herdr",
          target: { id: "test/entry" },
        },
        { agent: "coordinator", projectDirectory: repositoryRoot },
      )).sessionId

    return authed(raw, sessionHeaders({ sessionId: entry }))
  })

export const asClaimedEntry = (repositoryRoot: string, paneId: string) =>
  Effect.gen(function* () {
    const raw = yield* client

    const launched = yield* (yield* asCli(raw, repositoryRoot))["server.session"]["session.claim"]({
      headers: {},
      payload: {
        agent: "coordinator",
        harness: "pi",
        terminal: { id: `test/${paneId}` },
      },
    })

    return yield* asSession(raw, launched.sessionId)
  })

export const failureTag = <A, E extends { readonly _tag: string }>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit)
    ? Option.match(Cause.findErrorOption(exit.cause), { onNone: () => "defect", onSome: (e) => e._tag })
    : "success"
