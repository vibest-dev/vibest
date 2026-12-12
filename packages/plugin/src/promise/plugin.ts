import type { HarnessEditor } from "../builtin/harness.ts"
import type { RuntimeEditor } from "../builtin/runtime.ts"
import type {
  AgentEditor,
  AgentHooks,
  MachineHookOptions,
  MachineHooks,
  MachineNote,
  PluginOptions,
  Session,
  SessionHandoff,
  SessionHooks,
  SessionSend,
  SessionStop,
  SubscriptionReport,
  ToolHooks,
} from "../domain.ts"
import type { EventDomain } from "./event.ts"
import type { Definitions, Registration } from "./registration.ts"

type Awaitable<A> = Promise<A> | A

export interface Context {
  readonly options: PluginOptions
  readonly agent: {
    readonly hook: <Name extends keyof AgentHooks>(
      name: Name,
      callback: (event: AgentHooks[Name]) => Awaitable<void>,
    ) => Promise<Registration>
    readonly transform: (callback: (editor: AgentEditor) => void) => Promise<Registration>
  }
  readonly machine: {
    readonly hook: <Name extends keyof MachineHooks>(
      name: Name,
      callback: (event: MachineHooks[Name]) => Awaitable<ReadonlyArray<MachineNote> | void>,
      options?: MachineHookOptions,
    ) => Promise<Registration>
  }
  readonly runtime: Definitions<RuntimeEditor>
  readonly harness: Definitions<HarnessEditor>
  readonly subscription: { readonly report: (input: SubscriptionReport) => Promise<void> }
  readonly event: EventDomain
  readonly tool: {
    readonly hook: <Name extends keyof ToolHooks>(
      name: Name,
      callback: (event: ToolHooks[Name]) => Awaitable<void>,
    ) => Promise<Registration>
  }
  readonly session: {
    readonly hook: <Name extends keyof SessionHooks>(
      name: Name,
      callback: (event: SessionHooks[Name]) => Awaitable<void>,
    ) => Promise<Registration>
    readonly list: () => Promise<ReadonlyArray<Session.Info>>
    readonly get: (id: string) => Promise<Session.Info | undefined>
    readonly status: (id: string) => Promise<Session.Status | undefined>
    readonly sentIn: (sessionId: string, executionId: number) => Promise<number>
    readonly send: (input: SessionSend) => Promise<void>
    readonly stop: (id: string, options?: SessionStop) => Promise<boolean>
    readonly handoff: (id: string, choice: SessionHandoff) => Promise<string>
  }
}

export type Cleanup = () => Promise<void> | void

export interface Plugin {
  readonly id: string
  readonly setup: (context: Context) => Promise<Cleanup | void> | Cleanup | void
}

export const define = (plugin: Plugin) => plugin
