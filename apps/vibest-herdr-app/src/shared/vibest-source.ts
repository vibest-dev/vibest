import net from "net"

import type { AsyncContext } from "gpui-kit"
import { appHome, exec, home, readTextFile, setShared, shared } from "herdr"

import { REMOTE_READER } from "./remote-reader.ts"
import { SseResponse } from "./sse.ts"
import { LOCAL, type VibestState } from "./vibest-model.ts"
import { applyFrame, emptyState, type MachineView, machineView, type WatchEvent, withMachines } from "./watch-state.ts"

const RETRY_MS = 3000

interface Daemon {
  readonly url: string
  readonly port: number
  readonly token: string
  readonly protocol: number
}

interface FeedConfig {
  readonly home?: string
}

const vibestHome = async (): Promise<string> => {
  const text = await readTextFile(`${appHome()}/vibest.json`)
  const config: FeedConfig = text === null ? {} : JSON.parse(text)

  return config.home ?? `${home()}/.vibest`
}

const daemon = async (): Promise<Daemon | null> => {
  const text = await readTextFile(`${await vibestHome()}/vibestd.pid`)

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

const auth = (d: Daemon) => ({
  "vibest-token": d.token,
  "vibest-protocol": String(d.protocol),
})

interface LaunchParams {
  readonly projectId: string
  readonly harness: string
  readonly runtime: string
  readonly focus: boolean
  readonly fresh: boolean
}

interface Launched {
  readonly sessionId: string
}

interface SeenParams {
  readonly finished: number
}

const REMOTE_MS = 60_000

interface RemoteReply<T> {
  readonly status: number
  readonly body: (T & { message?: string }) | null
}

const there = async <T>(machine: string, method: string, path: string, body: string): Promise<T | null> => {
  const ran = await exec("python3", ["-c", REMOTE_READER, method, path, body], { on: machine, timeout: REMOTE_MS })

  if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n").at(-1) || `cannot reach vibest on ${machine}`)

  const reply: RemoteReply<T> = JSON.parse(ran.stdout)

  if (reply.status < 200 || reply.status >= 300) {
    throw new Error(reply.body?.message ?? `vibestd on ${machine} answered ${reply.status}`)
  }

  return reply.body
}

const call = async <T>(
  method: string,
  path: string,
  body?: LaunchParams | SeenParams,
  machine = LOCAL,
): Promise<T | null> => {
  if (machine !== LOCAL) return there<T>(machine, method, path, body ? JSON.stringify(body) : "")

  const d = await daemon()

  if (!d) throw new Error("vibestd is not running")

  const init: ShellFetchOptions = { method, headers: auth(d) }

  if (body) {
    init.headers = { ...auth(d), "content-type": "application/json" }
    init.body = JSON.stringify(body)
  }

  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()
  const reply: (T & { message?: string }) | null = text === "" ? null : JSON.parse(text)

  if (!response.ok) throw new Error(reply?.message ?? `vibestd answered ${response.status}`)

  return reply
}

export const launch = async (params: LaunchParams, machine: string): Promise<string | null> =>
  (await call<Launched>("POST", "/api/session/launch", params, machine))?.sessionId ?? null

export const markSeen = async (id: string, finished: number): Promise<void> => {
  await call<object>("POST", `/api/session/${id}/seen`, { finished })
}

export interface HarnessChoice {
  readonly harness: string
  readonly problem: string | null
}

export const harnesses = async (machine: string): Promise<HarnessChoice[]> =>
  (await call<HarnessChoice[]>("GET", "/api/harness", undefined, machine)) ?? []

const MACHINES = "vibest.machines"

type MachineViews = Readonly<Record<string, MachineView>>

const noViews: MachineViews = {}
const read = { raw: "", views: noViews }

const machineViews = (): MachineViews => {
  const raw = String(shared(MACHINES) ?? "")

  if (raw !== read.raw) {
    read.raw = raw
    read.views = raw === "" ? {} : JSON.parse(raw)
  }

  return read.views
}

export const everywhere = (local: VibestState): VibestState => withMachines(local, machineViews())

export const readMachine = async (name: string): Promise<MachineView> => {
  try {
    const event = await there<WatchEvent>(name, "GET", "/api/watch", "")

    return event ? machineView(event, name) : { projects: [], sessions: [], reason: "vibestd sent nothing" }
  } catch (error) {
    return { projects: [], sessions: [], reason: error instanceof Error ? error.message : String(error) }
  }
}

export const publishMachines = (views: MachineViews): void => {
  setShared(MACHINES, JSON.stringify(views))
}

export class VibestFeed {
  state: VibestState = emptyState("Connecting…")
  loaded = false
  settled = false

  start(cx: AsyncContext): void {
    cx.spawn(async (task) => {
      await this.watch(task).catch((error: Error) => {
        this.settled = true
        this.set(task, emptyState(`vibestd: ${error.message}`))
      })
      task.timer.after(RETRY_MS, (again) => this.start(again))
    })
  }

  set(cx: AsyncContext, state: VibestState): void {
    this.state = state
    cx.notify()
  }

  async watch(cx: AsyncContext): Promise<void> {
    const d = await daemon()

    if (!d) {
      this.settled = true

      return this.set(cx, emptyState("vibestd is not running"))
    }

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    await socket.write(`GET /api/watch HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (bytes === null) {
          if (sse.status !== 200) throw new Error(sse.refusal())

          this.settled = true

          return this.set(cx, { ...this.state, note: "vibestd ended the watch, reconnecting…" })
        }

        const frames = sse.push(bytes)

        if (frames.length > 0) {
          if (frames.some((frame) => frame.result?.some((event) => "projects" in event))) {
            this.loaded = true
            this.settled = true
          }

          this.set(cx, frames.reduce(applyFrame, this.state))
        }

        if (frames.some((frame) => frame.error)) return
      }
    } finally {
      socket.close()
    }
  }
}
