import { hookRoute } from "@vibest/protocol/protocol"
import type { Facts } from "@vibest/schema/harness-state"
import { HARNESS_HEADER } from "@vibest/schema/headers"
import type { EngineInterface, ToolCallInput } from "claude-code"

import { plain } from "./printed.ts"

const ASK_CLIENTS = `exec "\${VIBEST_CLI_PATH:-vibest}" harness hook ${hookRoute("claude", "request")} '${HARNESS_HEADER}: claude' 2>/dev/null`

type Env = "VIBEST_SESSION_ID" | "VIBEST_HOME" | "VIBEST_PROCESS_ID" | "HOME"

const inChat = ({ name, source }: { readonly name: string; readonly source: string }) =>
  source !== "builtin" || name === "compact"

export const turnOf = (usage?: { readonly output_tokens: number; readonly cache_read_input_tokens: number }) =>
  usage && { written: usage.output_tokens, cached: usage.cache_read_input_tokens }

export function nativeHost($: EngineInterface) {
  return {
    env: (name: Env) => {
      switch (name) {
        case "VIBEST_SESSION_ID":
          return $.env.get("VIBEST_SESSION_ID")
        case "VIBEST_HOME":
          return $.env.get("VIBEST_HOME")
        case "VIBEST_PROCESS_ID":
          return $.env.get("VIBEST_PROCESS_ID")
        case "HOME":
          return $.env.get("HOME")
      }
    },
    conversation: () => $.session.id(),
    cwd: () => $.session.cwd(),
    plugin: () => $.plugin.name,
    reasonFor: async (command: string) => (await $.tool.check({ tool: "Bash", input: { command } })).reason,
    fetch: (socketPath: string, path: string, headers: Record<string, string>, body: string) =>
      $.http.fetch(`http://vibestd${path}`, { method: "POST", socketPath, headers, body }),
    submit: (text: string, asUser: boolean, wait?: false) =>
      $.prompt.submit({ text, ...(asUser && { asUser }), ...(wait === false && { wait }) }),
    rewind: async (anchor: string) => {
      const id = await $.session.id()
      const rows = await $.session.messages({ id })
      const at = Array.isArray(rows) ? rows.findIndex((row) => row.handle === anchor) : -1

      if (!Array.isArray(rows) || at < 1) throw new Error("Claude Code cannot go back to before this message")
      const loaded = await $.session.load({ id, messages: rows.slice(0, at) })

      if (loaded.id === undefined) throw new Error(loaded.skip ?? "Claude Code did not go back")
    },
    promptBox: async () => (await $.prompt.read()).text,
    rateLimits: async () => (await $.session.usage()).rateLimits,
    abort: (turnId: string) => $.turn.abort({ turnId }),
    run: async (command: string, args: string) => plain((await $.command.run({ command, args })).text),
    facts: async (variant: string | null, turn?: ReturnType<typeof turnOf>): Promise<Facts> => {
      const [id, { context }, commands] = await Promise.all([$.session.model(), $.session.usage(), $.command.list()])

      return {
        model: { providerId: null, id, variant },
        usage:
          context.tokens === undefined
            ? null
            : { window: { measured: context.tokens, limit: context.window }, ...(turn && { turn }) },
        commands: commands.map((each) => ({
          name: each.name,
          description: each.description,
          terminal: !inChat(each),
        })),
      }
    },
    redraw: () => $.ui.invalidate("ui.render"),
    after: (ms: number, fn: () => void) => $.clock.after(ms, fn),
    status: (text: string | undefined) => $.ui.status(text),
    askClients: async (request: string) => {
      let answer = ""

      for await (const { stream, text } of $.process.spawn({ argv: ["sh", "-c", ASK_CLIENTS], input: request }))
        if (stream === "stdout") answer += text

      return answer
    },
    claudeCodePid: async () => {
      const pid = Number((await $.process.run(["sh", "-c", 'echo "$PPID"'])).stdout.trim())

      return Number.isInteger(pid) && pid > 1 ? pid : undefined
    },
  }
}

export type Host = ReturnType<typeof nativeHost>

const TOOL_CALL_RESERVED_KEYS = new Set(["tool", "tool_use_id", "consent", "agentId"])

export const toolInput = (event: ToolCallInput) =>
  Object.fromEntries(Object.entries(event).filter(([key]) => !TOOL_CALL_RESERVED_KEYS.has(key)))

export const timeout = <T>(promise: Promise<T>, ms: number, after: Host["after"]) =>
  new Promise<T>((resolve, reject) => {
    const timer = after(ms, () => reject(new Error(`no answer in ${ms} ms`)))
    promise.finally(() => timer.cancel()).then(resolve, reject)
  })
