import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { App } from "@vibest/core/app"
import { Bus } from "@vibest/core/bus"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Integrations } from "@vibest/core/integration/integration"
import { Credential } from "@vibest/core/provider/credential"
import { Processes } from "@vibest/core/runtime/processes"
import { HostEnv } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { SecretStore } from "@vibest/core/secret/store"
import { Layout } from "@vibest/schema/layout"
import { Effect, Layer, Stream } from "effect"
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
    storedOf: () => Effect.die("unused"),
    sequenceOf: () => Effect.die("unused"),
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

export interface McpRequest {
  readonly id?: string | number
  readonly method: string
  readonly params?: {
    readonly name?: string
    readonly protocolVersion?: string
    readonly arguments?: { readonly text?: string }
  }
}

export type McpReply = ReadonlyArray<object> | Stream.Stream<object> | undefined

const encoder = new TextEncoder()

export const mcpServer =
  (answer: (request: McpRequest, pid: number) => McpReply) =>
  (stdin: Stream.Stream<Uint8Array>, pid: number): Stream.Stream<Uint8Array> =>
    stdin.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.trim() !== ""),
      Stream.flatMap(
        (line) => {
          const reply = answer(JSON.parse(line), pid)

          return reply === undefined ? Stream.empty : Stream.isStream(reply) ? reply : Stream.fromIterable(reply)
        },
        { concurrency: "unbounded" },
      ),
      Stream.map((message) => encoder.encode(`${JSON.stringify(message)}\n`)),
    )

export interface FakeProcesses extends FakeSpawner.FakeSpawner {
  readonly signalled: Array<readonly [number, Processes.GroupSignal]>
  readonly onSignalGroup?: ((pid: number, signal: Processes.GroupSignal) => void) | undefined
}

export const fakeProcesses = (
  script: Parameters<typeof FakeSpawner.make>[0],
  options?: { readonly onSignalGroup?: (pid: number, signal: Processes.GroupSignal) => void },
): FakeProcesses => ({
  ...FakeSpawner.make(script),
  signalled: [],
  ...(options?.onSignalGroup !== undefined && { onSignalGroup: options.onSignalGroup }),
})

export const served = (answer: (request: McpRequest, pid: number) => McpReply) =>
  fakeProcesses(() => ({ serve: mcpServer(answer) }))

export const noProcess = fakeProcesses(() => Effect.die("this test starts no process"))

export const processesOf = (fake: FakeProcesses) =>
  Processes.layer.pipe(
    Layer.provide(
      Layer.succeed(Processes.ProcessPlatform, {
        liveness: (pid) => (fake.alive(pid) ? "alive" : "exited"),
        terminate: () => {},
        signalGroup: (pid, signal) => {
          fake.signalled.push([pid, signal])
          fake.onSignalGroup?.(pid, signal)
        },
        pid: 1,
        uid: undefined,
      }),
    ),
    Layer.provide(fake.layer),
  )

const files = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

export const withoutSecrets = (fake: FakeProcesses = noProcess) =>
  Layer.mergeAll(fake.layer, noSecrets, testApp, fakeRandom, processesOf(fake))

export const testMcpEnv = (vibestHome: string, fake: FakeProcesses = noProcess) => {
  const layoutLayer = Layer.effect(Layout, Layout.make(vibestHome)).pipe(Layer.provide(files))

  const base = Layer.mergeAll(
    files,
    fake.layer,
    layoutLayer,
    noopBusLayer,
    fakeRandom,
    processesOf(fake),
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
