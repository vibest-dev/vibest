import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import type { NewSession } from "@vibest/core/database/rows"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import * as Platform from "@vibest/platform-bun/bun"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Layer } from "effect"

export const testIdentity = Identity.Service.of({
  id: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  name: "test-host",
})

export const testIdentityLayer = Layer.succeed(Identity.Service, testIdentity)

export const memoryBus = Bus.layer.pipe(Layer.provide([Platform.sqlite(":memory:"), fakeRandom]))

const stores = () =>
  Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer).pipe(
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provide(testIdentityLayer),
  )

export const database = (filename: string) =>
  stores().pipe(
    Layer.provide(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provide([Platform.sqlite(filename), fakeRandom]),
  )

export const databaseWithSql = (filename: string) =>
  stores().pipe(
    Layer.provide(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(Layer.merge(Platform.sqlite(filename), fakeRandom)),
  )

export const databaseWithBusAndSql = (filename: string) =>
  stores().pipe(
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(Layer.merge(Platform.sqlite(filename), fakeRandom)),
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
