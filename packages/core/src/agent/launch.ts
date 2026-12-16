import { Harness as PluginHarness, type Launch } from "@vibest/plugin/builtin"
import { launchLine, SHELL_HANDOFF } from "@vibest/plugin/builtin/launch"
import { SESSION_ID_ENV, PROCESS_ID_ENV, SECRETS_KEY_ENV } from "@vibest/schema/caller-env"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { SessionLaunchFailed, HarnessUnavailable, type HarnessId } from "@vibest/schema/session"
import { Effect, FileSystem } from "effect"

import { cliEnv, Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import type { AgentsDomain } from "../plugin/domains.ts"
import { type Runtime, type Terminal } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import {
  configuredMcpServers,
  projectText,
  SystemPromptDirUnsafe,
  systemPrompt,
  systemPromptRoot,
  writeSystemPrompt,
  withTask,
} from "../session/system-prompt.ts"
import { Agents, agentNotFound } from "./registry.ts"

export { launchLine, type Launch }

export interface LaunchChoice {
  readonly harness?: string | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
}

export const LAUNCH_FIELDS = ["harness", "provider", "model"] as const

export interface LaunchGroup {
  readonly harness: string | undefined
  readonly provider: string | undefined
  readonly model: string | undefined
}

export const DEFAULT_HARNESS = "claude"

export const launchGroup = (
  flags: LaunchChoice,
  base: { readonly group: LaunchChoice; readonly by: string } | undefined,
) => {
  const from: LaunchChoice = base?.group ?? {}
  const harness = flags.harness ?? from.harness
  const provider = flags.provider ?? (harness === from.harness ? from.provider : undefined)
  const model = flags.model ?? (harness === from.harness && provider === from.provider ? from.model : undefined)
  const group: LaunchGroup = { harness, provider, model }

  const decisions: Record<string, string> = Object.fromEntries(
    LAUNCH_FIELDS.flatMap((field) =>
      flags[field] !== undefined ? [[field, "flag"]] : group[field] !== undefined && base ? [[field, base.by]] : [],
    ),
  )

  return { group, decisions }
}

export const defaultHarness = (
  configured: string | undefined,
  harnesses: ReadonlyArray<{ readonly harnessId: string; readonly status: { readonly type: string } }>,
) =>
  [configured, DEFAULT_HARNESS].find((id) => harnesses.some((h) => h.harnessId === id && h.status.type === "available"))

export const definitionIn = (agents: AgentsDomain, id: string) => {
  const found = agents.find(id)

  return found === undefined ? Effect.fail(agentNotFound(id, agents)) : Effect.succeed(found)
}

export const definitionOf = (id: string) => Effect.flatMap(Agents.Service, (agents) => definitionIn(agents, id))

const unsafeOnly = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catch((e) => (e instanceof SystemPromptDirUnsafe ? Effect.fail(e) : Effect.die(e))))

export const withProcess = (launch: Launch, process: number | undefined): Launch =>
  process === undefined ? launch : { ...launch, env: { ...launch.env, [PROCESS_ID_ENV]: String(process) } }

export const sessionCommand = Effect.fn("sessionCommand")(function* <E, R>(input: {
  readonly harness: HarnessId
  readonly agent: string
  readonly projectId: string
  readonly root: string
  readonly worktree?: string | undefined
  readonly systemPrompt?: string | undefined
  readonly provider: string | null
  readonly model: string | null
  readonly session: Effect.Effect<
    {
      readonly sessionId: string
      readonly harnessSessionId: string | null
      readonly projectId: string
      readonly process?: number | undefined
      readonly firstInput?: string | undefined
    },
    E,
    R
  >
  readonly message?: string | undefined
}) {
  const definition = yield* definitionOf(input.agent)
  const adapter = yield* (yield* Harnesses.Service).get(input.harness)
  const harness = yield* Harness.Service
  const layout = yield* Layout
  const vibest = yield* VibestCommand
  const unavailable = (message: string) => new HarnessUnavailable({ harness: input.harness, message })
  const providerError = adapter.checkProvider?.(input.provider)

  if (providerError) return yield* unavailable(providerError)

  if (!(yield* harness.lookUp(input.harness))) return yield* unavailable(`${adapter.binary} is not on PATH`)
  const pluginDir = yield* harness.plugin(input.harness)
  yield* unsafeOnly(systemPromptRoot)

  const env = {
    VIBEST_HOME: layout.home,
    ...(yield* cliEnv(vibest, input.harness)),
  }

  const text = input.systemPrompt === undefined ? yield* projectText(layout.project(input.projectId)) : undefined

  const mcpServers =
    input.systemPrompt === undefined ? yield* configuredMcpServers(layout.mcpConfig, definition.mcpServers) : []

  const saved = yield* input.session
  const scratchpadDir = layout.scratchpadDir(saved.projectId)
  const codemodeDir = layout.codemodeFolder(saved.projectId, saved.sessionId)

  const promptText = (yield* Secret.Service).redact(
    input.systemPrompt ??
      systemPrompt({
        system: definition.system,
        id: saved.sessionId,
        checkout: true,
        projectDir: layout.project(saved.projectId),
        scratchpadDir,
        codemodeDir,
        agents: (yield* Agents.Service).all,
        mcpServers,
        preferences: text?.preferences ?? "",
        memory: text?.memory ?? "",
      }),
  )

  const promptPath = yield* unsafeOnly(writeSystemPrompt(saved.sessionId, promptText))
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(layout.artifacts(saved.projectId), { recursive: true }).pipe(Effect.ignore)
  yield* fs.makeDirectory(layout.scratchRoot, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
  yield* fs.makeDirectory(scratchpadDir, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
  yield* fs.makeDirectory(codemodeDir, { recursive: true }).pipe(Effect.ignore)

  const commandEnv = {
    ...env,
    PATH: yield* harness.path,
    [SECRETS_KEY_ENV]: "",
    [SESSION_ID_ENV]: saved.sessionId,
    ...(saved.process !== undefined && { [PROCESS_ID_ENV]: String(saved.process) }),
  }

  const message = input.message ?? (saved.firstInput === undefined ? undefined : withTask(promptText, saved.firstInput))

  const launchInput = {
    worktreeDir: input.worktree ?? input.root,
    projectDir: layout.project(saved.projectId),
    scratchpadDir,
    systemPromptFile: promptPath,
    systemPrompt: promptText,
    provider: input.provider,
    model: input.model,
    harnessSessionId: saved.harnessSessionId,
    resume: saved.harnessSessionId !== null,
    pluginDir,
    vibestArgv: vibest,
    env: commandEnv,
  }

  return {
    harness: input.harness,
    argv: PluginHarness.harnessArgv(adapter, launchInput, message),
    ...(message !== undefined && { prompt: message }),
    system: promptText,
    env: PluginHarness.harnessEnv(adapter, launchInput),
  }
})

export const openInParentWorkspace = Effect.fn("Launch.openInParentWorkspace")(function* (
  h: Runtime,
  target: string | undefined,
  input: {
    readonly projectId: string
    readonly root: string
    readonly cwd?: string | undefined
    readonly label: string
    readonly home: string
    readonly env?: Readonly<Record<string, string>> | undefined
    readonly focus?: boolean | undefined
    readonly near?: Terminal | undefined
  },
) {
  return yield* h
    .open({
      projectId: input.projectId,
      directory: input.root,
      cwd: input.cwd ?? input.root,
      launch: {
        argv: SHELL_HANDOFF,
        env: { ...input.env, VIBEST_HOME: input.home },
      },
      label: input.label,
      ...(input.focus === true && { focus: true }),
      ...(input.near !== undefined && { near: input.near }),
      ...(target !== undefined && { target }),
    })
    .pipe(Effect.mapError((e) => new SessionLaunchFailed({ message: e.message })))
})
