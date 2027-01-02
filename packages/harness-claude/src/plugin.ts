import { hookRoute, isTaken, sessionHeaders, TAKE_ROUTE, WAIT_ROUTE } from "@vibest/protocol/protocol"
import { messageOf } from "@vibest/schema/error"
import { changedFacts, type Facts } from "@vibest/schema/harness-state"
import { liveText } from "@vibest/schema/live-text"
import { formatDelivery, type Taken } from "@vibest/schema/session"
import type { On, Register, ToolCallInput } from "claude-code"
import * as Predicate from "effect/Predicate"

import { answerable, type Asked, isDecision, judged, type SubagentCall, subagentCallOf } from "./asks.ts"
import { type Queued, takeQueued, withDeliveryContext } from "./delivery.ts"
import { errorFailure, refusalFailure } from "./failure.ts"
import { errorOf, type Json, member, parse } from "./json.ts"
import { type Host, nativeHost } from "./native-host.ts"
import { EFFORT_SET, effortAfter, MODEL_SET, plain, PRINTED, PRINTED_MS } from "./printed.ts"

declare const VIBEST_VERSION: string

export const RETRY_MS = 1000
export const WAIT_TRY_MS = 28_000
export const QUEUED_START_MS = 5000
export const LAUNCH_START_MS = 45_000
export const POLL_FAILURES_SHOWN = 5
export const GUARD_TRY_MS = 2000
export const GUARD_BACKOFF_MS = [100, 300, 900] as const
export const REPORT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const
export const REPORT_TRY_MS = 10_000
export const UNREACHABLE = "vibestd unreachable; the tool call is refused."
const ANSWERED = "Answered in a Vibest client."
const LAUNCH_NOT_SENT = `Claude Code did not start its first message within ${LAUNCH_START_MS / 1000} s; it may still stand in its input field`

const WAKE = /vibest: you have new messages \[([a-z0-9]{6})\]$/

type Reply = { readonly status: number; readonly body: Json | undefined }

interface Change {
  readonly kind: string
  readonly to: string
  readonly heard: () => void
  running: boolean
  made: boolean
  text: string | undefined
}

const byPerson = (kind: string) => kind === "composer" || kind === "bridge"

const TOOL_CALL_RESERVED_KEYS = new Set(["tool", "tool_use_id", "consent", "agentId"])

const toolInput = (event: ToolCallInput) =>
  Object.fromEntries(Object.entries(event).filter(([key]) => !TOOL_CALL_RESERVED_KEYS.has(key)))

const timeout = <T>(promise: Promise<T>, ms: number, after: Host["after"]) =>
  new Promise<T>((resolve, reject) => {
    const timer = after(ms, () => reject(new Error(`no answer in ${ms} ms`)))
    promise.finally(() => timer.cancel()).then(resolve, reject)
  })

const LAUNCH_TURN = "launch"

export function register(on: On) {
  const queue: Array<Taken> = []
  const queued: Array<Queued> = []
  let running: string | undefined
  let tracksSteps = false
  let entering = 0
  let asking = false
  let draining = false
  const submitted: Array<Taken> = []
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
  let live: ReturnType<typeof liveText> | undefined
  let effort: string | null = null
  let wanted: Json | undefined
  let switching = false
  let changing: Change | undefined
  let commandBegan = () => {}
  let told: Facts = {}
  let states: Promise<void> = Promise.resolve()
  let printed: string | undefined
  let notCompacted: string | undefined
  let writtenError: string | undefined
  let initialPending: number | undefined
  let launchOpen = true
  let turnSeen = false
  let commandRan = false
  let launchTimer: ReturnType<Host["after"]> | undefined
  let launched: Promise<void> | undefined
  let interruptFor: number | undefined
  let abortedFor: number | undefined

  const learned = (body: Json | undefined) => {
    const current = member(body, "processId")

    if (Predicate.isNumber(current)) processId = String(current)
    const execution = member(body, "executionId")

    return Predicate.isNumber(execution) ? execution : undefined
  }

  const acceptLaunch = (host: Host, ordered = false) => {
    launchTimer?.cancel()
    const executionId = initialPending
    initialPending = undefined

    if (executionId === undefined) return Promise.resolve()
    const send = () => report(host, hookRoute("claude", "prompt"), { type: "accepted", executionId })

    return ordered ? send() : inOrder(send)
  }

  const launch = async (host: Host, execution: number | undefined) => {
    if (!launchOpen || execution === undefined || bound !== undefined) return
    launchOpen = false
    bound = execution
    begun = "prompted"
    initialPending = execution

    if (running === undefined && !turnSeen) running = LAUNCH_TURN

    if (turnSeen || commandRan) await acceptLaunch(host, true)
    const failure = commandRan ? undefined : LAUNCH_NOT_SENT

    if (!turnSeen) launchTimer = host.after(LAUNCH_START_MS, () => endLaunch(host, execution, failure))
    void abortInterrupted(host)
  }

  const endLaunch = (host: Host, executionId: number, failure?: string) => {
    if (running !== LAUNCH_TURN) return
    launchTimer?.cancel()
    running = undefined
    initialPending = undefined
    void inOrder(() => {
      bound = undefined
      begun = undefined
      const end = { type: "execution.end", reply: "", executionId, ...(failure !== undefined && { failure }) }

      return report(host, hookRoute("claude", "execution-end"), end)
    })
  }

  const announce = (host: Host) => {
    const { promise: first, resolve: tried } = Promise.withResolvers<void>()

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
    for (const pause of [...REPORT_BACKOFF_MS, undefined]) {
      const r = await post(host, path, body, REPORT_TRY_MS).catch(() => undefined)

      if (r !== undefined && r.status < 500) {
        if (r.status < 300) answered?.(r.body)

        return
      }

      missed?.()

      if (pause === undefined) return
      await new Promise<void>((resolve) => host.after(pause, resolve))
    }
  }

  const tellState = async (host: Host, switched?: { readonly switchId: Json; readonly failure: string | null }) => {
    if (!(await identity(host).catch(() => undefined))) return
    const now = await host.facts(effort).catch((): Facts => ({}))
    const changed = changedFacts(told, now)

    if (switched !== undefined || Object.keys(changed).length > 0)
      await report(
        host,
        hookRoute("claude", "state"),
        { ...changed, ...(switched !== undefined && { switched }) },
        () => (told = { ...told, ...now }),
      )
  }

  const reportState = (host: Host, switched?: Parameters<typeof tellState>[1]) => {
    const sent = states.then(() => tellState(host, switched))
    states = sent.catch(() => undefined)

    return sent
  }

  const change = async (host: Host, kind: "model" | "effort", to: string) => {
    const before = effort
    let heard = () => {}

    const row = new Promise<void>((resolve) => (heard = resolve))

    const mine: Change = { kind, to, heard, running: true, made: false, text: undefined }
    changing = mine

    const answer = await host.run(kind, to).finally(() => (mine.running = false))

    if (answer === undefined) await timeout(row, PRINTED_MS, host.after).catch(() => undefined)
    const text = answer ?? mine.text

    if (kind === "effort") effort = effortAfter(text, before)

    if (!mine.made && !(kind === "effort" ? EFFORT_SET : MODEL_SET).test(text ?? ""))
      throw new Error(text ?? "Claude did not change it")
  }

  const switchModel = async (host: Host) => {
    if (switching || wanted === undefined) return
    switching = true
    const order = wanted
    wanted = undefined
    const model = member(member(order, "model"), "id")
    const variant = member(order, "variant")

    const failure = await (async () => {
      if (Predicate.isString(model)) await change(host, "model", model)

      if (Predicate.isString(variant)) await change(host, "effort", variant)

      return null
    })().catch(messageOf)

    switching = false
    await reportState(host, { switchId: member(order, "switchId") ?? null, failure })
  }

  const runCommand = async (host: Host, taken: Taken, { name, text }: NonNullable<Taken["command"]>) => {
    draining = true
    await reportTaken(host, taken)
    const began = new Promise<undefined>((resolve) => (commandBegan = () => resolve(undefined)))

    notCompacted = undefined

    const ran = host.run(name, text).then(
      (reply = "") => (reply === notCompacted ? { reply: "", failure: reply } : { reply }),
      (cause: unknown) => ({ reply: "", failure: messageOf(cause) }),
    )

    const ended = await Promise.race([began, ran])
    draining = false

    if (ended !== undefined)
      await inOrder(() => {
        const executionId = bound
        bound = undefined
        begun = undefined

        return report(host, hookRoute("claude", "execution-end"), {
          type: "execution.end",
          own: true,
          ...ended,
          ...(executionId !== undefined && { executionId }),
        })
      })

    if (queue.length > 0) host.redraw()
  }

  const inOrder = (send: () => Promise<void>) => {
    const sent = reports.then(send)
    reports = sent.catch(() => undefined)

    return sent
  }

  const idle = () => running === undefined && queued.length === 0 && entering === 0

  const forgetUnstarted = (host: Host, turnId: string) => {
    if (running !== undefined) return
    const dropped = takeQueued(queued, (q) => q.over === turnId)

    for (const q of dropped)
      if (q.taken !== undefined)
        void inOrder(() =>
          report(host, hookRoute("claude", "prompt"), {
            type: "accepted",
            messageIds: q.taken!.messageIds,
            refused: true,
            draft: true,
          }),
        )

    if (queue.length > 0) host.redraw()
    void ask(host)
  }

  const answered = (host: Host, r: Reply, what: string) => {
    if (r.status !== 200 && r.status !== 204) throw new Error(errorOf(r.body) ?? `${what} answered ${r.status}`)

    if (failures >= POLL_FAILURES_SHOWN) host.status(undefined)

    if (failures > 0) {
      told = {}
      void reportState(host)
    }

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

    const switchTo = member(waited.body, "switchModel")

    if (switchTo !== undefined) {
      wanted = switchTo
      host.redraw()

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
    inOrder(async () => {
      if (!(await identity(host).catch(() => undefined))) return
      launchOpen = false

      if (origin === "composer" && initialPending !== undefined) return acceptLaunch(host, true)

      bound = undefined
      begun = "prompted"

      return report(host, hookRoute("claude", "prompt"), { type: "input", text }, bind(host))
    })

  const reportOwnTurn = (host: Host) =>
    inOrder(async () => {
      if (begun !== undefined || !(await identity(host).catch(() => undefined))) return
      begun = "own"

      return report(host, hookRoute("claude", "prompt"), { type: "started" }, bind(host))
    })

  const reportTaken = (host: Host, taken: Taken, midTurn = false) => {
    launchOpen = false
    initialPending = undefined

    return inOrder(async () => {
      if (!(await identity(host).catch(() => undefined))) return

      if (!midTurn) {
        bound = undefined
        begun = "prompted"
      }

      return report(host, hookRoute("claude", "prompt"), { type: "accepted", messageIds: taken.messageIds }, bind(host))
    })
  }

  const settled = (host: Host, { tool_use_id, agentId }: ToolCallInput) => {
    const call = asked.get(tool_use_id)

    if (call === undefined) return
    asked.delete(tool_use_id)
    void report(host, hookRoute("claude", "request"), {
      type: "settled",
      tool_name: call.tool_name,
      tool_input: call.tool_input,
      ...(agentId !== undefined && { agent_id: agentId }),
    })
  }

  const liveFrom = (host: Host) =>
    liveText(
      async (written) => {
        const { body } = await post(host, hookRoute("claude", "live"), written, WAIT_TRY_MS)

        return { watched: member(body, "watched") === true }
      },
      (ms, wake) => void host.after(ms, wake),
    )

  const follow = () => {
    try {
      on("turn.step", async function* ($, event, next) {
        const host = nativeHost($)

        if (event.agentId === undefined) {
          effort = Predicate.isString(event.effort) ? event.effort : null

          if (running !== undefined)
            for (const q of takeQueued(
              queued,
              (item) => item.over === running && item.taken !== undefined && steers.has(item.taken),
            ))
              void reportTaken(host, q.taken!, true)
        }

        const written =
          event.agentId === undefined && (await host.env("VIBEST_SESSION_ID")) ? (live ??= liveFrom(host)) : undefined

        written?.clear()
        const stream = next(event)

        for await (const chunk of stream) {
          if (chunk.kind === "text") written?.add("text", chunk.index, chunk.text)
          else if (chunk.kind === "thinking") written?.add("reasoning", chunk.index)

          yield chunk
        }

        return await stream.result
      })
      tracksSteps = true
      on("session.measure", ($, e, next) => {
        if (e.changed.includes("context")) void reportState(nativeHost($))

        return next(e)
      })
      on("classic.PostModelSwitch", ($, e, next) => {
        effort = null

        if (changing?.kind === "model" && e.requested_model === changing.to) changing.made = true
        void reportState(nativeHost($))

        return next(e)
      })
      on("classic.PreModelSwitch", async (_$, e, next) => {
        const answer = await next(e)
        const ours = changing?.running === true && changing.kind === "model" && e.requested_model === changing.to

        return ours && answer.block === undefined && answer.permissionDecision === undefined
          ? { ...answer, permissionDecision: "allow" }
          : answer
      })
      on("session.append", { door: ["command", "notice"] }, ($, e, next) => {
        const row = e.message.content.map((block) => (block.type === "text" ? block.text : "")).join("")
        const text = plain(PRINTED.exec(row)?.[1])

        if (text !== undefined && e.agentId === undefined) {
          printed = text

          if (changing !== undefined && !byPerson(e.origin.kind) && text.toLowerCase().includes(changing.kind)) {
            changing.text ??= text
            changing.heard()
          }

          if (EFFORT_SET.test(text)) {
            effort = effortAfter(text, effort)
            void reportState(nativeHost($))
          }
        }

        return next(e)
      })
    } catch {}
  }

  on("session.start", async ($, e, next) => {
    follow()
    const host = nativeHost($)
    const ready = announce(host)
    launched ??= ready
    await ready

    if (await identity(host).catch(() => undefined)) {
      void ask(host)
      void reportState(host)
    }

    return next(e)
  })

  on("command.run", async ($, e, next) => {
    if (e.origin.kind === "composer") {
      commandRan = true
      await launched

      if (running === LAUNCH_TURN) {
        const host = nativeHost($)
        const execution = bound
        void acceptLaunch(host)

        if (e.command !== "compact" && execution !== undefined)
          launchTimer = host.after(LAUNCH_START_MS, () => endLaunch(host, execution))
      }
    }

    if (e.command === "compact") {
      await launched
      const execution = running === LAUNCH_TURN ? bound : undefined

      if (execution === undefined) return next(e)
      launchTimer?.cancel()
      initialPending = undefined

      try {
        return await next(e)
      } finally {
        endLaunch(nativeHost($), execution, notCompacted)
      }
    }

    if (e.command !== "effort") return next(e)
    printed = undefined
    const result = await next(e)
    effort = effortAfter(plain(result.text) ?? printed, effort)
    void reportState(nativeHost($))

    return result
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
    } catch (cause) {
      notCompacted = messageOf(cause)
      throw cause
    } finally {
      say(false)
    }
  })

  on("turn.start", async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const host = nativeHost($)
    turnSeen = true

    if (running === LAUNCH_TURN) void acceptLaunch(host)

    running = e.turnId
    writtenError = undefined
    void abortInterrupted(host)

    if (woke) {
      woke = false
      void ask(host)
    }

    const started = takeQueued(queued, (q) => q.text.trim() !== "" && e.text.includes(q.text.trim()))

    if (started.length > 0) initialPending = undefined

    for (const q of started)
      void (q.taken === undefined ? reportTyped(host, q.text, q.origin) : reportTaken(host, q.taken))
    void reportOwnTurn(host)

    return next(e)
  })

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    void switchModel(nativeHost($))
    const batch = queue[0]
    const steer = batch !== undefined && steers.has(batch)

    if (batch?.command !== undefined && !draining && idle()) {
      queue.shift()
      void runCommand(nativeHost($), batch, batch.command)
    } else if (batch !== undefined && !draining && (steer || idle())) {
      const host = nativeHost($)
      draining = true
      queue.shift()

      if (!steer) submitted.length = 0
      submitted.push(batch)
      let words = formatDelivery(batch.detail)
      const cut = words.includes("cut:")
      const asUser = words.includes("user:")
      words = words.replace("user:", "").replace("cut:", "")

      const send = () =>
        asUser ? $.prompt.submit({ text: words, asUser: true } as any) : host.submit(words, steer ? false : undefined)

      const rewind = async () => {
        const note = async (value: unknown) => {
          for await (const _ of $.process.spawn({
            argv: ["sh", "-c", 'cat >> "$VIBEST_HOME/cut.jsonl"'],
            input: JSON.stringify(value) + "\n",
          }));
        }

        const id = await $.session.id()
        const rows = await $.session.messages({ id })
        await note({ id, rows })
        const at = rows.findIndex((row: any) => row.role === "user" && String(row.text).includes("word-two-old"))

        try {
          const loaded = await $.session.load({ id, messages: rows.slice(0, at) })
          await note({ loadedWith: at, loaded, after: await $.session.id() })
        } catch (error) {
          await note({ error: String(error), at })
        }

        return send()
      }

      const sent = cut
        ? new Promise<Awaited<ReturnType<typeof send>>>((resolve, reject) =>
            $.clock.after(100, () => void rewind().then(resolve, reject)),
          )
        : send()

      void sent.then(
        async (r) => {
          draining = false

          if (r.drop !== undefined) {
            const at = submitted.indexOf(batch)

            if (at !== -1) submitted.splice(at, 1)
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
          const at = submitted.indexOf(batch)

          if (at !== -1) submitted.splice(at, 1)
          queue.unshift(batch)
          host.redraw()
        },
      )
    }

    return next(e)
  })

  on("classic.StopFailure", (_$, event, next) => {
    if (event.agent_id === undefined) writtenError = event.last_assistant_message

    return next(event)
  })

  on("turn.complete", async ($, event, next) => {
    if (event.agentId === undefined) {
      const host = nativeHost($)
      const written = writtenError
      writtenError = undefined
      launchTimer?.cancel()
      running = undefined
      live?.clear()

      if (interruptFor === bound) interruptFor = undefined
      submitted.splice(0, submitted.length, ...submitted.filter((item) => steers.has(item)))
      queued.splice(0, queued.length, ...queued.filter((q) => q.over === event.turnId))

      if (queued.length > 0) host.after(QUEUED_START_MS, () => forgetUnstarted(host, event.turnId))

      void inOrder(async () => {
        if (!(await identity(host).catch(() => undefined))) return
        const [executionId, own] = [bound, begun === "own"]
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
          ...(event.reason === "error" && { failure: errorFailure(written, rateLimits) }),
          ...(executionId !== undefined && { executionId }),
          ...(own && { own }),
          ...(rateLimits !== undefined && { rateLimits }),
        })
      })

      if (await identity(host).catch(() => undefined)) {
        if (queue.length > 0) host.redraw()
        void ask(host)
        void reportState(host)
      }
    }

    return next(event)
  })

  on("prompt.submit", async ($, event, next) => {
    const handle = async () => {
      const host = nativeHost($)

      const own = event.origin.kind === "plugin" && event.origin.name === host.plugin()
      const at = own ? submitted.findIndex((item) => formatDelivery(item.detail) === event.text) : -1
      const taken = !own || submitted.length === 0 ? undefined : submitted.splice(at === -1 ? 0 : at, 1)[0]

      if (own && taken === undefined) {
        if (event.command !== undefined) commandBegan()

        return next(event)
      }

      if (taken !== undefined) {
        const steer = steers.has(taken)
        const entered = withDeliveryContext(event, taken, steer)
        const over = event.turnId ?? running

        if (over !== undefined && (!steer || tracksSteps)) {
          const waiting = { text: event.text, origin: event.origin.kind, over, taken }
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
        void acceptLaunch(host)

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
      asked.set(event.tool_use_id, { tool_name: event.tool, tool_input: event.input, reason: verdict.reason })

    return verdict
  })

  on("tool.judge", async ($, event, next) => {
    if (!(await nativeHost($).env("VIBEST_SESSION_ID"))) return next(event)

    if (subagentCalls.get(event.tool_use_id)?.decision !== undefined) return { decision: "ask", reason: ANSWERED }

    return judged(asked.get(event.tool_use_id)?.reason, nativeHost($).reasonFor, () => next(event))
  })

  on("classic.PermissionRequest", async ($, event, next) => {
    const call = subagentCallOf(asked, subagentCalls, event)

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

    if (event.agentId === undefined) live?.clear()

    for (let n = 0; ; n++) {
      try {
        const r = await post(host, hookRoute("claude", "guard"), body, GUARD_TRY_MS)

        if (r.status === 200) {
          const deny = member(r.body, "deny")

          if (Predicate.isString(deny)) return { deny }
          const run = () => next(event)

          const ran =
            event.agentId === undefined ? run() : answerable(subagentCalls, event.agentId, event.tool_use_id, run)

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

    return next.called ? next(event) : { deny: UNREACHABLE }
  })
}

type _Assert<T extends true> = T

type _MatchesRegister = _Assert<typeof register extends Register ? true : false>
