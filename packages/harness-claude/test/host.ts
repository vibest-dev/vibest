import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterAll } from "@effect/vitest"
import type { Taken } from "@vibest/schema/session"

type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }

export type HookEvent = { readonly [key: string]: Json }

type HookFilter = { readonly component?: string; readonly tool?: string }

type Plugin = {
  register: (
    on: (event: string, a: HookFilter | Function, b?: Function) => { catch: (handler: Function) => void },
  ) => void
  RETRY_MS: number
  QUEUED_START_MS: number
  LAUNCH_START_MS: number
  POLL_FAILURES_SHOWN: number
  GUARD_BACKOFF_MS: ReadonlyArray<number>
  UNREACHABLE: string
}

const built = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-claude-plugin-"))
const pkg = path.join(import.meta.dirname, "..")
const r = childProcess.spawnSync("bun", ["script/build.ts", built, "0.0.0-test"], { cwd: pkg, encoding: "utf8" })

if (r.status !== 0) throw new Error(`build failed: ${r.stderr}`)

const hooks = JSON.parse(fs.readFileSync(path.join(built, "hooks/hooks.json"), "utf8")) as { modules: string[] }
export const plugin = (await import(path.join(built, "hooks", hooks.modules[0]!))) as Plugin

afterAll(() => fs.rmSync(built, { recursive: true, force: true }))

export const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

export type Request = { url: string; socketPath: string; headers: Record<string, string>; body: unknown }

export type Answer = { status: number; body?: unknown } | Error

export const SESSION = {
  VIBEST_SESSION_ID: "a1a10001-a1a1-4a1a-8a1a-a1a10001a1a1",
  VIBEST_HOME: "/vh",
}

export const WORKER = { ...SESSION, VIBEST_SESSION_ID: "w1" }

export const host = (env: Record<string, string> = SESSION, launch?: number, unknown?: string) => {
  const hooks: Record<string, Function> = {}
  const catches: Record<string, Function> = {}

  const on = (event: string, a: HookFilter | Function, b?: Function) => {
    if (event === unknown) throw new Error(`"${event}" is not an event`)
    hooks[event] = (b ?? a) as Function

    return { catch: (handler: Function) => void (catches[event] = handler) }
  }

  const requests: Request[] = []
  const submitted: string[] = []
  const waits: Array<boolean | undefined> = []
  const statuses: Array<string | undefined> = []
  const after: Array<{ ms: number; fn: () => void; cancelled: boolean }> = []
  const aborted: Array<string | undefined> = []
  const askedClients: Array<Json> = []

  const loaded: Loaded = { id: "c1" }

  const state = {
    conversation: "c1",
    redraws: 0,
    answer: (_r: Request): Answer | Promise<Answer> => ({ status: 204 }),
    submit: async (_text: string): Promise<{ text: string; drop?: undefined } | { drop: string }> => ({ text: "x" }),
    box: "",
    reasons: {} as Record<string, string>,
    clients: Promise.resolve(undefined) as Promise<Json | undefined>,
    rateLimits: undefined as ReadonlyArray<{ kind: string; percentUsed: number; resetsAt?: string }> | undefined,
    rows: [] as ReadonlyArray<{ handle: string }>,
    loaded,
  }

  const $ = {
    env: { get: async (name: string) => env[name] },
    session: {
      id: async () => state.conversation,
      cwd: async () => "/work",
      messages: async () => state.rows,
      load: async () => state.loaded,
      usage: async () => {
        if (state.rateLimits === undefined) throw new Error("no usage in this test")

        return { rateLimits: state.rateLimits }
      },
    },
    plugin: { name: "vibest", root: "/p" },
    tool: {
      check: async ({ input }: { input: { command: string } }) => ({
        decision: "ask",
        reason: state.reasons[input.command],
      }),
    },
    http: {
      fetch: async (url: string, init: { socketPath: string; headers: Record<string, string>; body: string }) => {
        const request = { url, socketPath: init.socketPath, headers: init.headers, body: JSON.parse(init.body) }
        requests.push(request)

        const a =
          launch !== undefined && url.endsWith("/api/hook/claude/ready")
            ? { status: 200, body: { executionId: launch } }
            : await state.answer(request)

        if (a instanceof Error) throw a

        return {
          status: a.status,
          ok: a.status < 300,
          headers: {},
          text: a.body === undefined ? "" : JSON.stringify(a.body),
        }
      },
    },
    prompt: {
      submit: (input: { text: string; wait?: boolean }) => {
        submitted.push(input.text)
        waits.push(input.wait)

        return state.submit(input.text)
      },
      read: async () => ({ text: state.box, cursor: state.box.length }),
    },
    ui: { invalidate: () => void (state.redraws += 1), status: (t: string | undefined) => void statuses.push(t) },
    turn: { abort: async (input: { turnId?: string }) => void aborted.push(input.turnId) },
    process: {
      run: async () => ({ exitCode: 0, stdout: "4242\n", stderr: "" }),
      spawn: async function* ({ input }: { input: string }) {
        askedClients.push(JSON.parse(input))
        const answer = await state.clients

        if (answer !== undefined) yield { stream: "stdout", text: JSON.stringify(answer) }
      },
    },
    clock: {
      after: (ms: number, fn: () => void) => {
        const t = { ms, fn, cancelled: false }
        after.push(t)

        return { cancel: () => void (t.cancelled = true) }
      },
    },
  }

  plugin.register(on)
  const pass = async (e: HookEvent) => e

  return {
    hooks,
    catches,
    requests,
    $,
    submitted,
    waits,
    statuses,
    aborted,
    askedClients,
    state,
    paths: () =>
      requests.flatMap((r) => {
        const p = r.url.replace("http://vibestd", "")

        return p === "/api/inbox/wait" ? [] : [p]
      }),
    judge: async (verdict: HookEvent, reason = "Asks first") => {
      const event = { tool: "Bash", input: { command: "rm -rf /elsewhere" }, tool_use_id: "t1" }
      let classified = 0

      await hooks["tool.check"]!($, event, async () => ({ decision: "ask", reason }))

      const answer = await hooks["tool.judge"]!($, event, async () => {
        classified += 1

        return verdict
      })

      return { ...answer, classified }
    },
    start: async () => {
      await hooks["session.start"]!($, { cwd: "/work" }, pass)
      await settle()
    },
    tick: async (ms?: number) => {
      const due = (t: { ms: number }) => (ms === undefined ? t.ms === 0 || t.ms === plugin.RETRY_MS : t.ms === ms)

      for (const t of after.filter((t) => due(t) && !t.cancelled)) {
        t.cancelled = true
        t.fn()
      }

      await settle()
    },
    turnStart: async (text: string, turnId: string) => {
      await hooks["turn.start"]!($, { text, turnId }, pass)
      await settle()
    },
    draw: async () => {
      const r = await hooks["ui.render"]!($, { component: "AbovePrompt" }, async () => "drawn")
      await settle()

      return r
    },
    prompt: (text: string, origin: HookEvent) => hooks["prompt.submit"]!($, { text, origin }, pass),
    executionComplete: (event: HookEvent) => hooks["turn.complete"]!($, event, pass),
    stopFailure: (written: string, agent?: string) =>
      hooks["classic.StopFailure"]!(
        $,
        { error: "server_error", last_assistant_message: written, ...(agent !== undefined && { agent_id: agent }) },
        pass,
      ),
    preTool: (event: HookEvent) => hooks["tool.call"]!($, event, pass),
    fire: async (ms: number) => {
      for (const t of after.filter((t) => t.ms === ms && !t.cancelled)) {
        t.cancelled = true
        t.fn()
      }

      await settle()
    },
  }
}

type Loaded = { id?: string; skip?: string }

export const batch = (execution: number, detail: (typeof Taken.Encoded)["detail"], content: string) => ({
  status: 200,
  body: { messageIds: [execution], content, detail },
})

export const ownSubmit = { kind: "plugin", name: "vibest" }

export const accepted = (r: Request) => {
  const body = r.body as { messageIds?: ReadonlyArray<number>; refused?: boolean }

  return body.messageIds !== undefined && body.refused !== true
    ? { status: 200, body: { executionId: body.messageIds[0] } }
    : undefined
}

export const inTurn = (r: Request) => (r.body as { turn?: boolean }).turn === true

export const inbox = (r: Request, takes: Array<Answer>, steers: Array<Answer> = []): Answer =>
  accepted(r) ??
  (r.url.endsWith("/wait")
    ? { status: 200, body: { ready: takes.length + steers.length > 0 } }
    : r.url.endsWith("/take")
      ? ((inTurn(r) ? steers : takes).shift() ?? { status: 204 })
      : { status: 204 })

export const idleTakes = (h: { requests: Request[] }) => h.requests.filter((r) => r.url.endsWith("/take") && !inTurn(r))
