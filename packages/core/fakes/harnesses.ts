import { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { Environment } from "@vibest/schema/environment"
import { HarnessUnavailable } from "@vibest/schema/session"
import { Effect, Layer, Predicate, type Scope } from "effect"

import { Harness } from "../src/harness.ts"
import { ListingFailed, normalizeModels } from "../src/harness/models.ts"
import { Harnesses } from "../src/harness/registry.ts"
import { Subscriptions } from "../src/harness/subscriptions.ts"
import { Identity } from "../src/identity.ts"
import type { HarnessDefinition, HarnessesDomain } from "../src/plugin/domains.ts"
import { Runtimes } from "../src/runtime/registry.ts"

const opt = (flag: string, value: string | null) => (value ? [flag, value] : [])

const providerModel = (provider: string | null, model: string | null) =>
  model ? [...opt("--provider", provider), "--model", model] : []

export const PI: HarnessDefinition = {
  delivery: "typed",
  id: "pi",
  binary: "pi",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  promptArgs: ["--"],
  launchArgs: (i) => [
    ...opt("--session-id", i.harnessSessionId),
    "--append-system-prompt",
    i.systemPrompt,
    "-e",
    `${i.pluginDir}/extension.mjs`,
    ...providerModel(i.provider, i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  executionEnd: PluginHarness.hookExecutionEnd,
  prompt: PluginHarness.hookPrompt,
}

const noProvider = (harness: string) => (provider: string | null) =>
  provider ? `${harness} has no provider option` : undefined

export const CLAUDE: HarnessDefinition = {
  delivery: "typed",
  id: "claude",
  binary: "claude",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  failureStatus: "blocked",
  promptArgs: ["--"],
  checkProvider: noProvider("claude"),
  launchArgs: (i) => [
    ...(i.harnessSessionId === null ? [] : [i.resume ? "--resume" : "--session-id", i.harnessSessionId]),
    "--append-system-prompt",
    i.systemPrompt,
    "--plugin-dir",
    i.pluginDir,
    ...opt("--model", i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  executionEnd: PluginHarness.hookExecutionEnd,
  prompt: PluginHarness.hookPrompt,
}

export const AGY: HarnessDefinition = {
  delivery: "typed",
  id: "agy",
  binary: "agy",
  promptStartsTurn: true,
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"], stopped: (screen) => screen.includes("Interrupted") },
  planWaits: (screen) => screen.includes("/artifact to review"),
  promptArgs: ["--prompt-interactive"],
  clearKeys: ["ctrl+e", "ctrl+u"],
  checkProvider: noProvider("agy"),
  launchArgs: (i) => [
    ...(i.resume && i.harnessSessionId ? ["--conversation", i.harnessSessionId] : []),
    ...opt("--model", i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : { decision: "allow" }),
  harnessSessionIdOf: (event) =>
    Predicate.isString(event.conversationId) && event.conversationId !== "" ? event.conversationId : undefined,
  executionEnd: (event) =>
    Effect.sync(() => {
      if (event.hookEventName !== "Stop" || event.continuationActive === true) return undefined
      const error = Predicate.isString(event.error) ? event.error : ""
      const conversation = Predicate.isString(event.conversationId) ? event.conversationId : undefined

      return {
        reply: Predicate.isString(event.text) ? event.text : "",
        ...(conversation !== undefined && conversation !== "" && { harnessSessionId: conversation }),
        ...(error !== "" && { failure: error }),
      }
    }),
  prompt: (event) => (event.hookEventName === "PreInvocation" && event.invocationNum === 0 ? {} : undefined),
}

export const GROK: HarnessDefinition = {
  delivery: "typed",
  id: "grok",
  binary: "grok",
  ownHarnessSessionId: true,
  systemPromptInPrompt: true,
  interrupt: { keys: ["ctrl+c"] },
  clearKeys: ["ctrl+a", "ctrl+k"],
  unreported: ["/compact"],
  failureStatus: "blocked",
  blockedByFailure: (screen) => screen.includes("Shift+Tab:mode"),
  promptArgs: ["--"],
  checkProvider: noProvider("grok"),
  launchArgs: (i) => [
    ...(i.harnessSessionId === null ? [] : i.resume ? ["-r", i.harnessSessionId] : ["-s", i.harnessSessionId]),
    ...opt("--model", i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : { decision: "allow" }),
  harnessSessionIdOf: (event) =>
    Predicate.isString(event.sessionId) && event.sessionId !== "" ? event.sessionId : undefined,
  executionEnd: (event) =>
    Effect.sync(() => {
      if (event.hook_event_name === "StopCancelled") return { reply: "", interrupted: event.cancelledBy === "user" }

      if (event.hook_event_name !== "Stop" || event.reason !== "end_turn") return undefined
      const conversation = Predicate.isString(event.sessionId) ? event.sessionId : undefined
      const error = Predicate.isString(event.error) ? event.error : ""

      return {
        reply: Predicate.isString(event.lastAssistantMessage) ? event.lastAssistantMessage : "",
        ...(error !== "" && { failure: error }),
        ...(conversation !== undefined && conversation !== "" && { harnessSessionId: conversation }),
      }
    }),
  prompt: (event) =>
    event.hook_event_name === "UserPromptSubmit" && Predicate.isString(event.prompt) && event.prompt.trim()
      ? { text: event.prompt }
      : undefined,
}

export const PULLING_PI: HarnessDefinition = { ...PI, id: "pulling-pi", delivery: "pull" }
export const PULLING_CLAUDE: HarnessDefinition = { ...CLAUDE, id: "pulling-claude", delivery: "pull" }

export const FIRST_IN_ARGV: HarnessDefinition = {
  ...AGY,
  id: "first",
  binary: "first",
  promptArgs: ["--first"],
}

export const HARNESSES: ReadonlyArray<HarnessDefinition> = [PI, CLAUDE, AGY, GROK]

export const harnessesFrom = (
  definitions: ReadonlyArray<HarnessDefinition> = HARNESSES,
): Effect.Effect<HarnessesDomain, never, Scope.Scope> =>
  Effect.tap(Harnesses.make, (harnesses) =>
    harnesses.transform((editor) =>
      [...definitions, ...(definitions.some((d) => d.id === PULLING_PI.id) ? [] : [PULLING_PI])].forEach((definition) =>
        editor.add(definition),
      ),
    ),
  )

export const noHostEnv = Layer.succeed(Runtimes.HostEnv, { drop: () => {} })

export const noTerminalProcesses = Layer.succeed(Runtimes.TerminalProcesses, () => Effect.succeed([]))

export const hereIdentity = Layer.succeed(Identity.Service, {
  id: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  name: "test-host",
})

export const runtimesLayer = Runtimes.layer.pipe(
  Layer.provide(noHostEnv),
  Layer.provide(noTerminalProcesses),
  Layer.provide(hereIdentity),
)

export const harnessesLayer = (definitions: ReadonlyArray<HarnessDefinition> = HARNESSES) =>
  Layer.effect(Harnesses.Service, harnessesFrom(definitions))

export interface HarnessStandIn {
  readonly hooked?: ReadonlyArray<string>
  readonly unusable?: ReadonlyArray<string>
  readonly models?: ReadonlyArray<string>
  readonly missingBinary?: ReadonlyArray<string>
  readonly harnesses?: ReadonlyArray<HarnessDefinition>
  readonly versions?: Readonly<Record<string, string>>
  readonly path?: string
}

export const harnessLayer = (options: HarnessStandIn = {}) => {
  const listed = (id: string, provider: string | null) =>
    normalizeModels(id, provider, [
      { model: "fake-model", default: true },
      { model: "fake-strong", default: false, resolved: "fake-strong-1", efforts: ["low", "max"] },
      ...(options.models ?? []).map((model) => ({ model, default: false })),
    ])

  const onPath = (id: string) => !(options.missingBinary ?? []).includes(id)
  const check = (id: string) => Effect.succeed({ onPath: onPath(id), version: options.versions?.[id], fails: false })

  return Layer.succeed(Harness.Service, {
    available: (id) => Effect.succeed(onPath(id)),
    lookUp: check,
    path: Effect.succeed(options.path ?? "/usr/bin:/bin"),
    followLoginShell: () => Effect.forkDetach(Effect.void),
    loginEnv: () => Effect.succeed(undefined),
    plugin: (id) =>
      (options.hooked ?? (options.harnesses ?? HARNESSES).map((h) => h.id)).includes(id)
        ? Effect.succeed(`/vibest/harnesses/${id}`)
        : Effect.fail(
            new HarnessUnavailable({
              harness: id,
              message: `vibest's ${id} plugin is missing: /vibest/harnesses/${id}`,
            }),
          ),
    setup: () => Effect.succeed(undefined),
    install: () => Effect.void,
    check,
    upgrade: () => Effect.succeed(undefined),
    seen: () => Effect.void,
    setVariants: () => Effect.void,
    invalidateModels: () => Effect.void,
    known: (id) => Effect.succeed(listed(id, null)),
    models: (id, provider) =>
      Effect.succeed(
        options.unusable?.includes(id)
          ? { models: [], failure: new ListingFailed({ reason: "no_list", message: "Not logged in" }), listedAt: 0 }
          : { models: listed(id, provider), failure: null, listedAt: 0 },
      ),
    listing: (id) =>
      Effect.succeed(
        options.unusable?.includes(id)
          ? { type: "failed", reason: "no_list", message: "Not logged in", listedAt: 0, retryAt: 30_000 }
          : { type: "listed", listedAt: 0 },
      ),
  })
}

export const subscriptionsLayer = Subscriptions.testLayer.pipe(Layer.provide(harnessLayer()))
