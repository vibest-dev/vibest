import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Layer } from "effect"

import { Bus } from "../src/bus.ts"
import { Config } from "../src/config.ts"
import { Database } from "../src/database/database.ts"
import type { NewSession } from "../src/database/rows.ts"
import { Identity } from "../src/identity.ts"
import { InboxStore } from "../src/inbox/store.ts"
import { ProjectStore } from "../src/project/store.ts"
import { Projectors } from "../src/reactor.ts"
import { RemoteStore } from "../src/remote/store.ts"
import { HarnessStates } from "../src/session/harness-state.ts"
import { SessionLive } from "../src/session/live.ts"
import { SessionStore } from "../src/session/store.ts"
import { harnessesLayer } from "./harnesses.ts"
import { fakeRandom } from "./secure-random.ts"

const RUNTIME = "herdr"

export const testIdentity = Identity.Service.of({
  id: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  name: "test-host",
})

export const testIdentityLayer = Layer.succeed(Identity.Service, testIdentity)

const stores = () =>
  Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer).pipe(
    Layer.provideMerge(Database.layer),
    Layer.provide(HarnessStates.layer),
    Layer.provide(Projectors.layer),
    Layer.provide(harnessesLayer()),
    Layer.provide(Config.testLayer()),
    Layer.provide(testIdentityLayer),
  )

export const database = <A, E>(sql: Layer.Layer<A, E>) =>
  stores().pipe(Layer.provide(Bus.layer), Layer.provide(SessionLive.layer), Layer.provide([sql, fakeRandom]))

export const databaseWithSql = <A, E>(sql: Layer.Layer<A, E>) =>
  stores().pipe(
    Layer.provide(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(Layer.merge(sql, fakeRandom)),
  )

export const databaseWithBusAndSql = <A, E>(sql: Layer.Layer<A, E>) =>
  stores().pipe(
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(Layer.merge(sql, fakeRandom)),
  )

export const session = (
  id: string,
  patch: Partial<Omit<NewSession, "projectId">> = {},
): Omit<NewSession, "projectId"> => ({
  agent: "general",
  name: "n",
  harnessId: "pi",
  provider: null,
  model: null,
  harnessSessionId: null,
  runtime: RUNTIME,
  terminal: { id: "default" },
  status: "unknown",
  startedAt: null,
  exitedAt: null,
  executionState: "none",
  executionPromptedAt: 0,
  createdAt: 1,
  lastActiveAt: 1,
  ...patch,
  id: Session.Id.make(patch.id ?? id),
})

export const place = { runtime: RUNTIME, target: { id: "test/p1" } }
