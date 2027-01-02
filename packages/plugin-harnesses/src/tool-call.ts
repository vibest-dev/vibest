import { Predicate, type Schema } from "effect"

import { record, text } from "./subscriptions/index.ts"

export const denyPreToolUse = (reason: string | undefined) =>
  reason
    ? {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      }
    : {}

export interface ToolNames {
  readonly shell: ReadonlySet<string>
  readonly command: string
  readonly cwd: string
  readonly files: ReadonlyMap<string, string>
  readonly paths: ReadonlyArray<string>
}

export const claudeToolCall =
  (names: ToolNames) =>
  (cwd: Schema.Json | undefined, name: Schema.Json | undefined, args: Schema.Json | undefined) => {
    const input = record(args) ?? {}
    const at = { ...(cwd !== undefined && { cwd }) }

    if (Predicate.isString(name) && names.shell.has(name)) {
      const own = text(input[names.cwd])
      const command = input[names.command]

      return {
        ...at,
        tool_name: "Bash",
        tool_input: { ...(command !== undefined && { command }), ...(own && { cwd: own }) },
      }
    }

    const tool = Predicate.isString(name) ? names.files.get(name) : undefined

    if (tool === undefined) return undefined
    const path = names.paths.map((key) => text(input[key])).find((value) => value !== undefined)

    return { ...at, tool_name: tool, tool_input: path === undefined ? {} : { path } }
  }
