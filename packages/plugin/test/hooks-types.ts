import type { AgentHooks, EnvironmentHooks, HOOKS, SessionHooks, ToolHooks } from "../src/domain.ts"

type Must<T extends true> = T

export type HookChecks = [
  Must<keyof SessionHooks extends (typeof HOOKS.session)[number] ? true : false>,
  Must<keyof AgentHooks extends (typeof HOOKS.agent)[number] ? true : false>,
  Must<keyof ToolHooks extends (typeof HOOKS.tool)[number] ? true : false>,
  Must<keyof EnvironmentHooks extends (typeof HOOKS.environment)[number] ? true : false>,
]
