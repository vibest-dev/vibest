import { DEVICE_SIGN_IN_PATH } from "@vibest/protocol/groups/device"
import { HttpServerResponse } from "effect/http"

import { Web } from "./web.ts"

export * as TailnetDoor from "./tailnet-door.ts"

type Read = (name: string) => string | undefined

const LOOPBACK = /^(127\.0\.0\.1|localhost)(:\d+)?$/

export const proxied = (read: Read) => read("x-forwarded-host") !== undefined || read("x-forwarded-for") !== undefined

export const onLoopback = (read: Read) => !proxied(read) && LOOPBACK.test(read("host") ?? "")

export type Admission =
  | { readonly type: "device" }
  | { readonly type: "sign_in" }
  | { readonly type: "link" }
  | { readonly type: "refused"; readonly status: 401 | 403; readonly message: string }

export const admission = (request: {
  readonly method: string
  readonly path: string
  readonly tailnet: string | undefined
  readonly read: Read
  readonly device: boolean
}): Admission => {
  const { method, path, tailnet, read } = request
  const host = read("host")?.toLowerCase().replace(/:443$/, "")

  if (
    host === undefined ||
    host !== tailnet ||
    read("origin") !== undefined ||
    read("tailscale-funnel-request") !== undefined
  )
    return {
      type: "refused",
      status: 403,
      message: "from another device only the Vibest app gets in, through Tailscale",
    }

  if (path === Web.ENTER && Web.isPage(method, path)) return { type: "link" }

  if (path === DEVICE_SIGN_IN_PATH && method === "POST") return { type: "sign_in" }

  if (request.device) return { type: "device" }

  return {
    type: "refused",
    status: 401,
    message: "not signed in: run vibest device add on the computer and scan the code with the Vibest app",
  }
}

const STYLE =
  ":root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:24rem;margin:20vh auto 0;padding:0 1.5rem}a{display:block;margin:2rem 0;padding:.9rem;border-radius:.8rem;background:#2563eb;color:#fff;text-align:center;text-decoration:none;font-weight:600}"

export const linkPage = (tailnet: string, code: string) => {
  const link = `https://${tailnet}${Web.ENTER}?code=${encodeURIComponent(code)}`

  return Web.secured(
    HttpServerResponse.html(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vibest</title><style>${STYLE}</style><h1>Sign in with the Vibest app</h1><p>This link signs the Vibest app on this phone in to your computer. The page itself signs nobody in.</p><a href="vibest://connect?link=${encodeURIComponent(link)}">Open the Vibest app</a></html>`,
    ).pipe(HttpServerResponse.setHeader("cache-control", "no-store")),
  )
}
