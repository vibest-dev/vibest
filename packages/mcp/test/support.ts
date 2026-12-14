import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { App } from "@vibest/core/app"
import { Bus } from "@vibest/core/bus"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { Integrations } from "@vibest/core/integration/integration"
import { Credential } from "@vibest/core/provider/credential"
import { Processes } from "@vibest/core/runtime/processes"
import { HostEnv } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { SecretStore } from "@vibest/core/secret/store"
import { Layout } from "@vibest/schema/layout"
import { Effect, Layer } from "effect"
import { Digest } from "effect/crypto"

import { McpMetadataCache } from "../src/metadata-cache.ts"
import { McpOAuthCallback } from "../src/oauth-callback.ts"
import { McpPool } from "../src/pool.ts"

export const withTempDirAsync = async <A>(prefix: string, fn: (dir: string) => Promise<A>): Promise<A> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))

  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const noopBusLayer = Layer.succeed(
  Bus.Service,
  Bus.Service.of({
    subscribe: () => Effect.die("unused"),
    publish: () => Effect.succeed(undefined as never),
    transaction: (effect) => effect,
    afterCommit: () => Effect.undefined,
    logPage: () => Effect.die("unused"),
    project: () => Effect.undefined,
    rebuild: Effect.void,
  }),
)

const noIntegrationsLayer = Layer.succeed(
  Integrations.Service,
  Integrations.Service.of({
    register: () => Effect.void,
    list: Effect.die("unused"),
    connectKey: () => Effect.die("unused"),
    oauth: {
      connect: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      complete: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
)

export const noSecrets = Layer.succeed(
  Secret.Service,
  Secret.Service.of({
    list: Effect.die("unused"),
    set: () => Effect.die("unused"),
    remove: () => Effect.die("unused"),
    known: Effect.die("unused"),
    redact: (text) => text,
    redactJson: (text) => text,
    resolve: () => Effect.die("unused"),
    read: () => Effect.die("unused"),
    write: () => Effect.die("unused"),
  }),
)

const testApp = Layer.succeed(App.Service, { version: "0.0.0-test" })

export const testProcesses = Processes.layer.pipe(
  Layer.provide(
    Layer.succeed(Processes.ProcessPlatform, {
      liveness: (pid) => Processes.livenessOf(() => process.kill(pid, 0)),
      terminate: (pid) => process.kill(pid, "SIGTERM"),
      signalGroup: (pid, signal) => process.kill(-pid, signal),
      pid: process.pid,
      uid: process.getuid?.(),
    }),
  ),
  Layer.provide(BunServices.layer),
)

export const withoutSecrets = Layer.mergeAll(BunServices.layer, noSecrets, testApp, fakeRandom, testProcesses)

export const testMcpEnv = (vibestHome: string) => {
  const layoutLayer = Layer.effect(Layout, Layout.make(vibestHome)).pipe(Layer.provide(BunServices.layer))

  const base = Layer.mergeAll(
    BunServices.layer,
    layoutLayer,
    noopBusLayer,
    fakeRandom,
    testProcesses,
    McpOAuthCallback.none,
  )

  const secrets = Secret.layer.pipe(
    Layer.provideMerge(Credential.layer),
    Layer.provideMerge(SecretStore.layer),
    Layer.provideMerge(Layer.succeed(HostEnv, { drop: () => {} })),
    Layer.provideMerge(Digest.layerWebCrypto),
  )

  return Layer.mergeAll(McpPool.layer(), noIntegrationsLayer, McpMetadataCache.layer(vibestHome)).pipe(
    Layer.provideMerge(secrets),
    Layer.provideMerge(base),
    Layer.provideMerge(testApp),
  )
}
