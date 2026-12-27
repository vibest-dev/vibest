import { SessionStore } from "@vibest/core/session/store"
import { SessionNotFound } from "@vibest/schema/session"
import { Context, Effect, Layer } from "effect"

import * as CallerChecks from "./caller.ts"
import type { MethodOf } from "./caller.ts"

export * as PersonSession from "./person-session.ts"

export const PERSONS_CHAT = {
  why: "shows and changes how the person's agent runs, so only the user may call it",
  actionBy: "user",
} as const

const make = Effect.gen(function* () {
  const { userOnly } = yield* CallerChecks.Service
  const sessionStore = yield* SessionStore.Service

  const find = (method: MethodOf<"user">, input: string, why?: Parameters<typeof userOnly>[1]) =>
    userOnly(method, why).pipe(
      Effect.andThen(sessionStore.resolveSession(input)),
      Effect.catchTag("AmbiguousSession", (e) =>
        Effect.fail(new SessionNotFound({ sessionId: input, message: e.message })),
      ),
    )

  return { find }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/PersonSession") {}

export const layer = Layer.effect(Service, make)
