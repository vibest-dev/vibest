import { Effect, Stream, type Scope } from "effect"

import type { Environment, EnvironmentHooks, EnvironmentNote, PluginOptions } from "./builtin/index.ts"
import type { Plugin } from "./builtin/plugin.ts"
import type * as Runtime from "./builtin/runtime.ts"

export const environmentHooks = (
  plugin: Plugin,
  options: PluginOptions = {},
): Effect.Effect<
  {
    readonly runtimes: ReadonlyArray<Runtime.RuntimeDefinition>
    readonly fire: (
      hook: keyof EnvironmentHooks,
      event: Environment.Info,
      runtime?: string,
    ) => Effect.Effect<ReadonlyArray<EnvironmentNote>>
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const runtimes: Array<Runtime.RuntimeDefinition> = []

    const hooks: Array<{
      readonly name: string
      readonly runtime: string | undefined
      readonly callback: (event: Environment.Info) => Effect.Effect<ReadonlyArray<EnvironmentNote> | void>
    }> = []

    const editor: Runtime.RuntimeEditor = {
      add: (definition) => {
        const at = runtimes.findIndex((existing) => existing.id === definition.id)

        if (at === -1) runtimes.push(definition)
        else runtimes[at] = definition
      },
    }

    const registration = { dispose: Effect.void }
    yield* plugin.effect({
      options,
      failed: () => undefined,
      agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
      tool: { hook: () => Effect.succeed(registration) },
      environment: {
        hook: (name, callback, hookOptions) =>
          name === "connect.after" || name === "remove.after"
            ? Effect.sync(() => {
                hooks.push({ name, runtime: hookOptions?.runtime, callback })

                return registration
              })
            : Effect.die(new Error(`unsupported hook environment.${String(name)}`)),
      },
      runtime: { transform: (f) => Effect.sync(() => (f(editor), registration)) },
      harness: { transform: () => Effect.succeed(registration) },
      subscription: { report: () => Effect.void },
      event: { subscribe: () => Stream.empty },
      generate: { decisions: () => Effect.die("unused") },
      session: {
        hook: () => Effect.succeed(registration),
        list: () => Effect.succeed([]),
        get: () => Effect.succeed(undefined),
        status: () => Effect.succeed(undefined),
        sentIn: () => Effect.succeed(0),
        workflowStatus: () => Effect.succeed(undefined),
        issuesOf: () => Effect.succeed(new Map()),
        keptByAutomation: () => Effect.succeed(new Set()),
        archive: () => Effect.void,
        send: () => Effect.void,
        stop: () => Effect.succeed(false),
      },
    })

    return {
      runtimes,
      fire: (hook, input, runtime) =>
        Effect.gen(function* () {
          const notes: Array<EnvironmentNote> = []

          for (const entry of hooks)
            if (
              entry.name === hook &&
              (runtime === undefined || entry.runtime === undefined || entry.runtime === runtime)
            )
              notes.push(...((yield* entry.callback(Object.freeze({ ...input }))) ?? []))

          return notes
        }),
    }
  })
