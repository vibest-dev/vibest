import { HarnessUnavailable } from "@vibest/schema/session"
import { Effect, Layer, Predicate, type Scope } from "effect"

import { Harness } from "../src/harness.ts"
import { ListingFailed, normalizeModels } from "../src/harness/models.ts"
import { Harnesses } from "../src/harness/registry.ts"
import { Subscriptions } from "../src/harness/subscriptions.ts"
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
  ready: "integration",
  promptArgs: ["--"],
  launchArgs: (i) => [
    ...opt("--session-id", i.harnessSessionId),
    "--append-system-prompt",
    i.systemPromptFile,
    "-e",
    `${i.pluginDir}/extension.mjs`,
    ...providerModel(i.provider, i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  executionEnd: (event) => {
    if (event.type !== "agent_settled") return undefined
    const aborted = event.aborted === true
    const error = Predicate.isString(event.error) ? event.error : ""

    return {
      reply: Predicate.isString(event.text) ? event.text : "",
      ...(aborted ? { interrupted: true } : error !== "" ? { failure: error } : {}),
      ...(Predicate.isNumber(event.execution) && { executionId: event.execution }),
    }
  },
  userPrompt: (event) => {
    if (event.type === "accepted") {
      const ids = Array.isArray(event.ids) ? event.ids.filter(Predicate.isNumber) : []

      if (ids.length > 0) return { ids }

      return Predicate.isNumber(event.execution) ? { executionId: event.execution } : undefined
    }

    return event.type !== "input" || !Predicate.isString(event.text) || event.text.trim() === ""
      ? undefined
      : { text: event.text }
  },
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
  ready: "integration",
  promptArgs: ["--"],
  checkProvider: noProvider("claude"),
  launchArgs: (i) => [
    ...(i.harnessSessionId === null ? [] : [i.resume ? "--resume" : "--session-id", i.harnessSessionId]),
    "--append-system-prompt-file",
    i.systemPromptFile,
    "--plugin-dir",
    i.pluginDir,
    ...opt("--model", i.model),
  ],
  models: { args: () => [], answer: () => undefined },
  executionEnd: (event) => {
    if (event.hook_event_name !== "ExecutionComplete") return undefined
    const reply = Predicate.isString(event.last_assistant_message) ? event.last_assistant_message : ""
    const execution = Predicate.isNumber(event.execution) ? event.execution : undefined
    const named = execution === undefined ? {} : { executionId: execution }

    if (event.reason === "aborted") return { reply, interrupted: true, ...named }

    if (event.reason === "answer") return { reply, ...named }

    return { reply, failure: "error: the execution ended on an API error", ...named }
  },
  userPrompt: (event) => {
    if (event.hook_event_name === "PromptSubmit" && event.origin === "vibest") {
      const ids = Array.isArray(event.ids) ? event.ids.filter(Predicate.isNumber) : []

      if (ids.length > 0) return { ids, ...(event.refused === true && { refused: true as const }) }

      return Predicate.isNumber(event.execution) ? { executionId: event.execution } : undefined
    }

    return event.hook_event_name !== "PromptSubmit" || !Predicate.isString(event.text) || !event.text.trim()
      ? undefined
      : { text: event.text }
  },
}

export const AGY: HarnessDefinition = {
  delivery: "typed",
  id: "agy",
  binary: "agy",
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"] },
  ready: "runtime",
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
  executionEnd: (event) => {
    if (event.hookEventName !== "Stop" || event.continuationActive === true) return undefined
    const error = Predicate.isString(event.error) ? event.error : ""
    const conversation = Predicate.isString(event.conversationId) ? event.conversationId : undefined

    return {
      reply: "",
      ...(conversation !== undefined && conversation !== "" && { harnessSessionId: conversation }),
      ...(error !== "" && { failure: error }),
    }
  },
  userPrompt: (event) => (event.hookEventName === "PreInvocation" ? { activity: true } : undefined),
}

export const GROK: HarnessDefinition = {
  delivery: "typed",
  id: "grok",
  binary: "grok",
  ownHarnessSessionId: true,
  systemPromptInPrompt: true,
  interrupt: { keys: ["ctrl+c"] },
  clearKeys: ["ctrl+a", "ctrl+k"],
  ready: "runtime",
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
  executionEnd: (event) => {
    if (event.hook_event_name !== "Stop" || event.reason !== "end_turn") return undefined
    const conversation = Predicate.isString(event.sessionId) ? event.sessionId : undefined
    const error = Predicate.isString(event.error) ? event.error : ""

    return {
      reply: Predicate.isString(event.lastAssistantMessage) ? event.lastAssistantMessage : "",
      ...(error !== "" && { failure: error }),
      ...(conversation !== undefined && conversation !== "" && { harnessSessionId: conversation }),
    }
  },
  userPrompt: (event) =>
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

export const runtimesLayer = Runtimes.layer.pipe(Layer.provide(noHostEnv), Layer.provide(noTerminalProcesses))

export const harnessesLayer = (definitions: ReadonlyArray<HarnessDefinition> = HARNESSES) =>
  Layer.effect(Harnesses.Service, harnessesFrom(definitions))

export interface HarnessStandIn {
  readonly hooked?: ReadonlyArray<string>
  readonly unusable?: ReadonlyArray<string>
  readonly models?: ReadonlyArray<string>
  readonly missingBinary?: ReadonlyArray<string>
  readonly harnesses?: ReadonlyArray<HarnessDefinition>
}

export const harnessLayer = (options: HarnessStandIn = {}) =>
  Layer.succeed(Harness.Service, {
    available: (id) => Effect.succeed(!(options.missingBinary ?? []).includes(id)),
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
    version: () => Effect.succeed(undefined),
    models: (id, provider) =>
      Effect.succeed(
        options.unusable?.includes(id)
          ? { models: [], failure: new ListingFailed({ reason: "no-list", message: "Not logged in" }), listedAt: 0 }
          : {
              models: normalizeModels(id, provider, [
                { model: "fake-model", default: true },
                ...["fake-strong", ...(options.models ?? [])].map((model) => ({ model, default: false })),
              ]),
              failure: null,
              listedAt: 0,
            },
      ),
    listing: (id) =>
      Effect.succeed(
        options.unusable?.includes(id)
          ? { type: "failed", reason: "no-list", message: "Not logged in", listedAt: 0, retryAt: 30_000 }
          : { type: "listed", listedAt: 0 },
      ),
  })

export const subscriptionsLayer = Subscriptions.testLayer.pipe(Layer.provide(harnessLayer()))
