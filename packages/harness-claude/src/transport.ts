import { sessionHeaders } from "@vibest/protocol/protocol"

import { errorOf, type Json, parse } from "./json.ts"

export const REPORT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const
export const REPORT_TRY_MS = 10_000

export type Reply = { readonly status: number; readonly body: Json | undefined }

export interface TransportHost {
  readonly env: (
    name: "VIBEST_SESSION_ID" | "VIBEST_HOME" | "VIBEST_PROCESS_ID" | "HOME",
  ) => Promise<string | undefined>
  readonly conversation: () => Promise<string | undefined>
  readonly cwd: () => Promise<string | undefined>
  readonly fetch: (
    socketPath: string,
    path: string,
    headers: Record<string, string>,
    body: string,
  ) => Promise<{ readonly status: number; readonly text: string }>
  readonly after: (ms: number, fn: () => void) => { readonly cancel: () => void }
  readonly status: (text: string | undefined) => void
}

export const timeout = <T>(promise: Promise<T>, ms: number, after: TransportHost["after"]) =>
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

export const identity = async (host: TransportHost) => {
  const sessionId = await host.env("VIBEST_SESSION_ID")

  if (!sessionId) return undefined
  const home = (await host.env("VIBEST_HOME")) || `${(await host.env("HOME")) ?? ""}/.vibest`

  return { sessionId, socket: `${home}/vibest.sock` }
}

export const createTransport = (pluginVersion: string, getProcessId: () => string | undefined) => {
  let mismatched = false

  const post = async <Body>(host: TransportHost, path: string, body: Body, ms: number): Promise<Reply> => {
    const who = await identity(host)

    if (!who) throw new Error("not an VIBEST session")

    const headers = sessionHeaders({
      sessionId: who.sessionId,
      harnessSessionId: await host.conversation().catch(() => undefined),
      harness: "claude",
      directory: await host.cwd().catch(() => undefined),
      pluginVersion,
      process: getProcessId() ?? (await host.env("VIBEST_PROCESS_ID")),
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
    host: TransportHost,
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

        if (r.status < 300) answered?.(r.body)
      } catch {}

      const pause = REPORT_BACKOFF_MS[n]

      if (retry) missed?.()

      if (!retry || pause === undefined) return
      await new Promise<void>((resolve) => host.after(pause, resolve))
      await attempt(n + 1)
    }

    await attempt(0)
  }

  return { post, report }
}
