import { hookRoute, isTaken, sessionHeaders, TAKE_ROUTE, WAIT_ROUTE } from "@vibest/protocol/protocol"
import { HARNESS_HEADER } from "@vibest/schema/headers"
import { formatDelivery, type Taken } from "@vibest/schema/session"
import type { EngineInterface, On, PermissionRequestDecision, Register, ToolCallInput } from "claude-code"
import * as Predicate from "effect/Predicate"

declare const VIBEST_VERSION: string

export const RETRY_MS = 1000
export const WAIT_TRY_MS = 28_000
export const QUEUED_START_MS = 5000
export const LAUNCH_START_MS = 60_000
export const POLL_FAILURES_SHOWN = 5
export const GUARD_TRY_MS = 2000
export const GUARD_BACKOFF_MS = [100, 300, 900] as const
export const REPORT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const
export const REPORT_TRY_MS = 10_000
export const UNREACHABLE = "vibestd unreachable; the tool call is refused."
const ANSWERED = "Answered in a Vibest client."
const LAUNCH_NOT_SENT = "Claude Code did not start its first message within 60 s; it may still stand in its input field"

const ASK_CLIENTS = `exec "\${VIBEST_CLI_PATH:-vibest}" harness hook ${hookRoute("claude", "request")} '${HARNESS_HEADER}: claude' 2>/dev/null`

const WAKE = /vibest: you have new messages \[([a-z0-9]{6})\]$/

export const shown = (detail: Taken["detail"]) => formatDelivery(detail)

type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }

type Reply = { readonly status: number; readonly body: Json | undefined }

type Env = "VIBEST_SESSION_ID" | "VIBEST_HOME" | "VIBEST_PROCESS_ID" | "HOME"

function nativeHost($: EngineInterface) {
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
    fetch: (socketPath: string, path: string, headers: Record<string, string>, body: string) =>
      $.http.fetch(`http://vibestd${path}`, { method: "POST", socketPath, headers, body }),
    submit: (text: string, wait?: false) => $.prompt.submit(wait === false ? { text, wait } : { text }),
    promptBox: async () => (await $.prompt.read()).text,
    rateLimits: async () => (await $.session.usage()).rateLimits,
    abort: (turnId: string) => $.turn.abort({ turnId }),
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

type Host = ReturnType<typeof nativeHost>

const TOOL_CALL_RESERVED_KEYS = new Set(["tool", "tool_use_id", "consent", "agentId"])

const toolInput = (event: ToolCallInput) =>
  Object.fromEntries(Object.entries(event).filter(([key]) => !TOOL_CALL_RESERVED_KEYS.has(key)))

const timeout = <T>(promise: Promise<T>, ms: number, after: Host["after"]) =>
  new Promise<T>((resolve, reject) => {
    const timer = after(ms, () => reject(new Error(`no answer in ${ms} ms`)))
    promise.then(
      (value) => {
        timer.cancel()
        resolve(value)
      },
      (cause: unknown) => {
        timer.cancel()
        reject(cause)
      },
    )
  })

const parse = (text: string): Json | undefined => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const isFields = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  value instanceof Object && !Array.isArray(value)

const member = (body: Json | undefined, name: string) => (isFields(body) ? body[name] : undefined)

const refusalFailure = (refusal: { readonly category: string | null; readonly explanation: string | null }) => {
  const why = [refusal.category, refusal.explanation].filter((x) => x !== null && x !== "").join(": ")

  return `refusal: ${why || "the model refused to answer"}`
}

const errorOf = (body: Json | undefined) => {
  const message = member(body, "message")

  if (Predicate.isString(message)) return message
  const error = member(body, "error")

  return Predicate.isString(error) ? error : undefined
}

const isDecision = (value: Json | undefined): value is PermissionRequestDecision & { readonly [key: string]: Json } =>
  member(value, "behavior") === "allow" || member(value, "behavior") === "deny"

type Asked = { readonly tool_name: string; readonly tool_input: unknown }

type SubagentCall = {
  readonly agentId: string
  readonly answer: (decision: PermissionRequestDecision) => void
  decision?: PermissionRequestDecision
  ran?: true
}

type Queued = { readonly text: string; readonly origin: string; readonly over: string; readonly taken?: Taken }

const LAUNCH_TURN = "launch"

export function register(on: On) {
  const queue: Array<Taken> = []
  const queued: Array<Queued> = []
  let running: string | undefined
  let entering = 0
  let asking = false
  let draining = false
  let submitted: Taken | undefined
  let failures = 0
  let mismatched = false
  let reports: Promise<void> = Promise.resolve()
  let processId: string | undefined
  let bound: number | undefined
  let begun: "prompted" | "own" | undefined
  let woke = false
  let lastSent = ""
  const steers = new WeakSet<Taken>()
  const asked = new Map<string, Asked>()
  const subagentCalls = new Map<string, SubagentCall>()
  let initialPending: number | undefined
  let launchOpen = true
  let turnSeen = false
  let commandRan = false
  let launched: Promise<void> | undefined
  let interruptFor: number | undefined
  let abortedFor: number | undefined

  const learned = (body: Json | undefined) => {
    const current = member(body, "processId")

    if (Predicate.isNumber(current)) processId = String(current)
    const execution = member(body, "executionId")

    return Predicate.isNumber(execution) ? execution : undefined
  }

  const launch = async (host: Host, execution: number | undefined) => {
    if (!launchOpen || execution === undefined || bound !== undefined) return
    launchOpen = false
    bound = execution
    begun = "prompted"
    initialPending = execution

    if (running === undefined && !turnSeen) {
      running = LAUNCH_TURN
      host.after(LAUNCH_START_MS, () => endLaunchWithoutTurn(host, execution))
    }

    await report(host, hookRoute("claude", "prompt"), { type: "accepted", executionId: execution })
    void abortInterrupted(host)
  }

  const endLaunchWithoutTurn = (host: Host, executionId: number) => {
    if (running !== LAUNCH_TURN) return
    running = undefined
    initialPending = undefined

    void inOrder(() => {
      bound = undefined
      begun = undefined

      return report(host, hookRoute("claude", "execution-end"), {
        type: "execution.end",
        reply: "",
        ...(!commandRan && { failure: LAUNCH_NOT_SENT }),
        executionId,
      })
    })
  }

  const announce = (host: Host) => {
    let tried = () => {}
    const first = new Promise<void>((resolve) => (tried = resolve))

    void inOrder(async () => {
      if (!(await identity(host).catch(() => undefined))) return tried()
      const pid = await host.claudeCodePid().catch(() => undefined)
      let answer: { readonly body: Json | undefined } | undefined
      await report(
        host,
        hookRoute("claude", "ready"),
        pid === undefined ? {} : { pid },
        (body) => (answer = { body }),
        tried,
      )

      if (answer !== undefined) await launch(host, learned(answer.body))
      tried()
    })

    return first
  }

  const identity = async (host: Host) => {
    const sessionId = await host.env("VIBEST_SESSION_ID")

    if (!sessionId) return undefined
    const home = (await host.env("VIBEST_HOME")) || `${(await host.env("HOME")) ?? ""}/.vibest`

    return { sessionId, socket: `${home}/vibest.sock` }
  }

  const post = async <Body>(host: Host, path: string, body: Body, ms: number): Promise<Reply> => {
    const who = await identity(host)

    if (!who) throw new Error("not an VIBEST session")

    const headers = sessionHeaders({
      sessionId: who.sessionId,
      harnessSessionId: await host.conversation().catch(() => undefined),
      harness: "claude",
      directory: await host.cwd().catch(() => undefined),
      pluginVersion: VIBEST_VERSION,
      process: processId ?? (await host.env("VIBEST_PROCESS_ID")),
    })

    const r = await timeout(
      host.fetch(who.socket, path, { ...headers, "content-type": "application/json" }, JSON.stringify(body)),
      ms,
      host.after,
    )

    const reply = { status: r.status, body: parse(r.text) }

    if (reply.status === 409) {
      mismatched = true
      host.status(`VIBEST: ${errorOf(reply.body) ?? "vibest was updated; run vibest server restart --agents"}`)
    } else if (mismatched) {
      mismatched = false
      host.status(undefined)
    }

    return reply
  }

  const report = async <Body>(
    host: Host,
    path: string,
    body: Body,
    answered?: (body: Json | undefined) => void,
    missed?: () => void,
  ) => {
    const attempt = async (n: number): Promise<void> => {
      let retry = true

      try {
        const r = await post(host, path, body, REPORT_TRY_MS)
        retry = r.status >= 500

        if (r.status === 200) answered?.(r.body)
      } catch {}

      const pause = REPORT_BACKOFF_MS[n]

      if (retry) missed?.()

      if (!retry || pause === undefined) return
      await new Promise<void>((resolve) => host.after(pause, resolve))
      await attempt(n + 1)
    }

    await attempt(0)
  }

  const inOrder = (send: () => Promise<void>) => {
    const sent = reports.then(send)
    reports = sent.catch(() => undefined)

    return sent
  }

  const idle = () => running === undefined && queued.length === 0 && entering === 0

  const forgetUnstarted = (host: Host, turnId: string) => {
    if (running !== undefined) return
    queued.splice(0, queued.length, ...queued.filter((q) => q.over !== turnId))

    if (queue.length > 0) host.redraw()
    void ask(host)
  }

  const answered = (host: Host, r: Reply, what: string) => {
    if (r.status !== 200 && r.status !== 204) throw new Error(errorOf(r.body) ?? `${what} answered ${r.status}`)

    if (failures >= POLL_FAILURES_SHOWN) host.status(undefined)
    failures = 0
  }

  const take = async (host: Host) => {
    const waited = await post(host, WAIT_ROUTE, {}, WAIT_TRY_MS)

    if (waited.status === 409) return false
    answered(host, waited, "wait")

    const interrupt = member(waited.body, "interruptExecutionId")

    if (Predicate.isNumber(interrupt)) {
      interruptFor = interrupt
      await abortInterrupted(host)

      return true
    }

    if (member(waited.body, "ready") !== true) return true
    const turn = running !== undefined

    if (woke || (!turn && !idle()) || draining || queue.length > 0) return false
    const r = await post(host, TAKE_ROUTE, { turn }, REPORT_TRY_MS)

    if (r.status === 409) return false
    answered(host, r, "take")

    if (r.status === 204) return true

    if (!isTaken(r.body)) throw new Error("take answered an unknown shape")

    if (turn) steers.add(r.body)
    queue.push(r.body)
    host.redraw()

    return true
  }

  const abortInterrupted = async (host: Host) => {
    const turn = running
    const execution = interruptFor

    if (execution === undefined || execution !== bound || execution === abortedFor) return

    if (turn === undefined || turn === LAUNCH_TURN) return
    abortedFor = execution
    await host.abort(turn).catch(() => undefined)
  }

  const bind = (host: Host) => (body: Json | undefined) => {
    const execution = member(body, "executionId")

    if (!Predicate.isNumber(execution)) return
    bound = execution
    void abortInterrupted(host)
  }

  const ask = async (host: Host) => {
    if (asking || woke) return
    asking = true
    let pause = 0

    try {
      if (!(await take(host))) pause = RETRY_MS
    } catch {
      pause = RETRY_MS
      failures += 1

      if (failures === POLL_FAILURES_SHOWN) host.status("VIBEST: vibestd does not answer; still trying")
    } finally {
      asking = false
    }

    host.after(pause, () => void ask(host))
  }

  const holdsDraft = async (host: Host) => {
    const box = (await host.promptBox()).trim()

    return box !== "" && box !== lastSent.trim()
  }

  const askOnceDraftIsGone = (host: Host) => {
    const look = async () => {
      if (!woke) return

      if (await holdsDraft(host)) askOnceDraftIsGone(host)
      else {
        woke = false
        void ask(host)
      }
    }

    host.after(RETRY_MS, () => void look())
  }

  const reportTyped = (host: Host, text: string, origin: string) =>
    inOrder(() => {
      launchOpen = false

      if (origin === "composer" && initialPending !== undefined) {
        initialPending = undefined

        return Promise.resolve()
      }

      bound = undefined
      begun = "prompted"

      return report(host, hookRoute("claude", "prompt"), { type: "input", text }, bind(host))
    })

  const reportOwnTurn = (host: Host) =>
    inOrder(() => {
      if (begun !== undefined) return Promise.resolve()
      begun = "own"

      return report(host, hookRoute("claude", "prompt"), { type: "started" }, bind(host))
    })

  const reportTaken = (host: Host, taken: Taken) => {
    launchOpen = false
    initialPending = undefined

    return inOrder(() => {
      bound = undefined
      begun = "prompted"

      return report(host, hookRoute("claude", "prompt"), { type: "accepted", messageIds: taken.messageIds }, bind(host))
    })
  }

  const settled = (host: Host, { tool_use_id, agentId }: ToolCallInput) => {
    const call = asked.get(tool_use_id)

    if (call === undefined) return
    asked.delete(tool_use_id)
    void report(host, hookRoute("claude", "request"), {
      type: "settled",
      ...call,
      ...(agentId !== undefined && { agent_id: agentId }),
    })
  }

  const subagentCallOf = (request: Asked & { readonly agent_id?: string }) => {
    const input = JSON.stringify(request.tool_input)

    return [...subagentCalls].find(([id, { agentId }]) => {
      const call = asked.get(id)

      return (
        agentId === request.agent_id &&
        call?.tool_name === request.tool_name &&
        JSON.stringify(call.tool_input) === input
      )
    })?.[1]
  }

  const answerable = async <T>(agentId: string, toolUseId: string, run: () => Promise<T>) => {
    let answer = (_decision: PermissionRequestDecision) => {}
    const answered = new Promise<PermissionRequestDecision>((resolve) => (answer = resolve))
    const call: SubagentCall = { agentId, answer }
    subagentCalls.set(toolUseId, call)
    const inTerminal = run()
    const decision = await Promise.race([answered, inTerminal.then(() => undefined)])

    if (decision === undefined) return inTerminal
    call.decision = decision

    return run()
  }

  on("session.start", async ($, e, next) => {
    const host = nativeHost($)
    const ready = announce(host)
    launched ??= ready
    await ready

    if (await identity(host).catch(() => undefined)) void ask(host)

    return next(e)
  })

  on("command.run", async ($, e, next) => {
    if (e.origin.kind === "composer") commandRan = true

    return next(e)
  })

  on("session.compact", async ($, e, next) => {
    if (e.agentId !== undefined || e.trigger === "precompute") return next(e)
    const host = nativeHost($)

    if (!(await identity(host).catch(() => undefined))) return next(e)

    const say = (running: boolean) =>
      void inOrder(() => report(host, hookRoute("claude", "prompt"), { type: "compaction", running }))

    say(true)

    try {
      return await next(e)
    } finally {
      say(false)
    }
  })

  on("turn.start", async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const host = nativeHost($)
    turnSeen = true
    running = e.turnId
    void abortInterrupted(host)

    if (woke) {
      woke = false
      void ask(host)
    }

    const started = queued.filter((q) => q.text.trim() !== "" && e.text.includes(q.text.trim()))

    if (started.length > 0) {
      queued.splice(0, queued.length, ...queued.filter((q) => !started.includes(q)))
      initialPending = undefined
    }

    if (!(await identity(host).catch(() => undefined))) return next(e)

    for (const q of started)
      void (q.taken === undefined ? reportTyped(host, q.text, q.origin) : reportTaken(host, q.taken))
    void reportOwnTurn(host)

    return next(e)
  })

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const batch = queue[0]
    const steer = batch !== undefined && steers.has(batch)

    if (batch !== undefined && !draining && (steer || idle())) {
      const host = nativeHost($)
      draining = true
      queue.shift()
      submitted = batch
      await host.submit(shown(batch.detail), steer ? false : undefined).then(
        async (r) => {
          draining = false

          if (r.drop !== undefined) {
            submitted = undefined
            woke = true
            const draft = await holdsDraft(host)
            void report(host, hookRoute("claude", "prompt"), {
              type: "accepted",
              messageIds: batch.messageIds,
              refused: true,
              ...(draft && { draft: true }),
            })

            if (draft) askOnceDraftIsGone(host)
          }

          if (queue.length > 0) host.redraw()
        },
        () => {
          draining = false
          submitted = undefined
          queue.unshift(batch)
          host.redraw()
        },
      )
    }

    return next(e)
  })

  on("turn.complete", async ($, event, next) => {
    if (event.agentId === undefined) {
      const host = nativeHost($)
      const who = await identity(host).catch(() => undefined)
      running = undefined

      if (interruptFor === bound) interruptFor = undefined
      queued.splice(0, queued.length, ...queued.filter((q) => q.over === event.turnId))

      if (queued.length > 0) host.after(QUEUED_START_MS, () => forgetUnstarted(host, event.turnId))

      if (who) {
        void inOrder(async () => {
          const executionId = bound
          const own = begun === "own"
          bound = undefined
          begun = undefined
          initialPending = undefined
          launchOpen = false
          const rateLimits = await host.rateLimits().catch(() => undefined)

          return report(host, hookRoute("claude", "execution-end"), {
            type: "execution.end",
            reply: event.answer,
            ...(event.reason === "aborted" && { interrupted: true }),
            ...(event.reason === "refusal" && { failure: refusalFailure(event.refusal) }),
            ...(event.reason === "error" && {
              failure: rateLimits?.some((limit) => limit.percentUsed >= 100)
                ? "usage limit reached"
                : "error: the execution ended on an API error",
            }),
            ...(executionId !== undefined && { executionId }),
            ...(own && { own }),
            ...(rateLimits !== undefined && { rateLimits }),
          })
        })

        if (queue.length > 0) host.redraw()
        void ask(host)
      }
    }

    return next(event)
  })

  on("prompt.submit", async ($, event, next) => {
    const handle = async () => {
      const host = nativeHost($)

      const own = event.origin.kind === "plugin" && event.origin.name === host.plugin()
      const taken = own ? submitted : undefined

      if (own && taken === undefined) return next(event)

      if (taken !== undefined) {
        submitted = undefined

        const entered = event.text.includes(taken.content.trim())
          ? event
          : { ...event, context: [...(event.context ?? []), taken.content] }

        if (event.turnId !== undefined && !steers.has(taken)) {
          const waiting = { text: event.text, origin: event.origin.kind, over: event.turnId, taken }
          queued.push(waiting)
          const result = await next(entered)

          if (result.drop !== undefined) queued.splice(queued.indexOf(waiting), 1)

          return result
        }

        void reportTaken(host, taken)

        return next(entered)
      }

      await launched

      if ((event.origin.kind === "composer" || event.origin.kind === "bridge") && event.turnId !== undefined) {
        const typed = { text: event.text, origin: event.origin.kind, over: event.turnId }
        queued.push(typed)
        const entered = await next(event)

        if (entered.drop !== undefined) queued.splice(queued.indexOf(typed), 1)

        return entered
      }

      if (event.origin.kind === "composer" && initialPending !== undefined) {
        initialPending = undefined

        return next(event)
      }

      if (event.origin.kind !== "composer" && event.origin.kind !== "bridge") return next(event)
      initialPending = undefined

      if (!(await identity(host).catch(() => undefined))) return next(event)
      const wake = WAKE.exec(event.text.trim())?.[1]

      const woken =
        wake === undefined ? undefined : await post(host, TAKE_ROUTE, { wake }, REPORT_TRY_MS).catch(() => undefined)

      if (woken?.status === 200 && isTaken(woken.body)) {
        void reportTaken(host, woken.body)

        return next({ ...event, context: [...(event.context ?? []), woken.body.content] })
      }

      void reportTyped(host, event.text, event.origin.kind)

      return next(event)
    }

    const person = event.origin.kind === "composer" || event.origin.kind === "bridge"

    if (person) lastSent = event.text

    if (!person || event.turnId !== undefined) return handle()
    entering += 1

    try {
      return await handle()
    } finally {
      entering -= 1
      void ask(nativeHost($))
    }
  })

  on("tool.check", async ($, event, next) => {
    const verdict = await next(event)

    if (verdict.decision === "ask" && event.tool_use_id !== undefined && (await nativeHost($).env("VIBEST_SESSION_ID")))
      asked.set(event.tool_use_id, { tool_name: event.tool, tool_input: event.input })

    return verdict
  })

  on("classic.PermissionRequest", async ($, event, next) => {
    const call = subagentCallOf(event)

    if (call === undefined) return next(event)

    if (call.decision !== undefined) return { decision: call.decision }

    void nativeHost($)
      .askClients(JSON.stringify({ ...event, type: "asked" }))
      .then(
        (answer) => {
          const decision = member(member(parse(answer), "hookSpecificOutput"), "decision")

          if (isDecision(decision)) call.answer(decision)
        },
        () => {},
      )

    return next(event)
  })

  on("tool.run", async ($, event, next) => {
    settled(nativeHost($), event)
    const call = subagentCalls.get(event.tool_use_id)

    if (call?.decision === undefined) return next(event)

    if (call.ran) return { deny: ANSWERED }
    call.ran = true

    return next(event)
  })

  on("tool.call", async ($, event, next) => {
    const host = nativeHost($)

    if (!(await host.env("VIBEST_SESSION_ID"))) return next(event)
    const body = { tool_name: event.tool, tool_input: toolInput(event), cwd: await host.cwd() }

    for (let n = 0; ; n++) {
      try {
        const r = await post(host, hookRoute("claude", "guard"), body, GUARD_TRY_MS)

        if (r.status === 200) {
          const deny = member(r.body, "deny")

          if (Predicate.isString(deny)) return { deny }
          const run = () => next(event)

          const ran = event.agentId === undefined ? run() : answerable(event.agentId, event.tool_use_id, run)

          return ran.finally(() => {
            subagentCalls.delete(event.tool_use_id)
            settled(host, event)
          })
        }

        if (r.status < 500) return { deny: `vibest refused the tool call: ${errorOf(r.body) ?? `status ${r.status}`}` }
      } catch {}

      const pause = GUARD_BACKOFF_MS[n]

      if (pause === undefined) return { deny: UNREACHABLE }
      await new Promise<void>((resolve) => host.after(pause, resolve))
    }
  }).catch(async ($, event, next) => {
    try {
      if (!(await nativeHost($).env("VIBEST_SESSION_ID"))) return undefined
    } catch {
      return undefined
    }

    if (next.called) return next(event)

    return { deny: UNREACHABLE }
  })
}

type _Assert<T extends true> = T

type _MatchesRegister = _Assert<typeof register extends Register ? true : false>
