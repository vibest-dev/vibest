import { DEVICE_SIGN_IN_PATH } from "@vibest/protocol/groups/device"
import type { Device } from "@vibest/schema/device"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { nextPattern } from "@vibest/schema/web"
import { Effect, Option, Predicate } from "effect"
import { HttpServerResponse } from "effect/http"

import { Devices } from "./devices.ts"
import type { WebAssets } from "./web-assets.ts"

export * as Web from "./web.ts"

const cookieName = (port: number) => `vibest_web_${port}`

type Read = (name: string) => string | undefined

export interface Door {
  readonly via: Device.Via
  readonly origin: string
  readonly cookie: string
}

const LOOPBACK = /^(127\.0\.0\.1|localhost)(:\d+)?$/

const proxied = (read: Read) => read("x-forwarded-host") !== undefined || read("x-forwarded-for") !== undefined

export const onLoopback = (read: Read) => !proxied(read) && LOOPBACK.test(read("host") ?? "")

export const doorOf = (read: Read, port: number, tailnet: string | undefined): Door | undefined => {
  const host = read("host")?.toLowerCase()

  if (host === `127.0.0.1:${port}` && !proxied(read))
    return { via: "local", origin: `http://${host}`, cookie: cookieName(port) }

  if (tailnet === undefined || host?.replace(/:443$/, "") !== tailnet) return undefined

  return read("tailscale-funnel-request") === undefined
    ? { via: "tailscale", origin: `https://${tailnet}`, cookie: cookieName(Devices.httpsPortOf(tailnet)) }
    : undefined
}

const SECURITY = {
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
}

const IMMUTABLE = "public, max-age=31536000, immutable"

const HTML = "text/html; charset=utf-8"

const TYPES = new Map([
  ["html", HTML],
  ["js", "text/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["json", "application/json"],
  ["webmanifest", "application/manifest+json"],
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["ico", "image/x-icon"],
  ["woff2", "font/woff2"],
  ["wasm", "application/wasm"],
  ["txt", "text/plain; charset=utf-8"],
])

const contentType = (path: string) => TYPES.get(path.slice(path.lastIndexOf(".") + 1)) ?? "application/octet-stream"

export type Admission =
  | { readonly type: "bearer" }
  | { readonly type: "cookie" }
  | { readonly type: "page" }
  | { readonly type: "sign_in" }
  | { readonly type: "refused"; readonly status: 401 | 403; readonly message: string }

const refused = (status: 401 | 403, message: string): Admission => ({ type: "refused", status, message })

export const ENTER = "/auth/enter"

const isApi = (path: string) => path === "/api" || path.startsWith("/api/") || path === "/openapi.json"

export const isPage = (method: string, path: string) => (method === "GET" || method === "HEAD") && !isApi(path)

export const admission = (request: {
  readonly method: string
  readonly path: string
  readonly port: number
  readonly door: Door | undefined
  readonly read: Read
  readonly bearer: boolean
  readonly cookie: boolean
}): Admission => {
  const { path, port, door, read } = request
  const origin = read("origin")
  const ours = door !== undefined && (origin === undefined || origin === door.origin)
  const here = door?.origin ?? `http://127.0.0.1:${port}`

  if (isPage(request.method, path)) {
    if (!ours) return refused(403, `open the web UI at ${here}`)

    if (path === ENTER || request.cookie) return { type: "page" }

    return refused(
      401,
      door.via === "local"
        ? "not signed in: open the web UI again from herdr-app or with vibest web"
        : "not signed in: run vibest device add on the computer and open the new link",
    )
  }

  if (request.method === "POST" && path === DEVICE_SIGN_IN_PATH)
    return ours ? { type: "sign_in" } : refused(403, `sign in at ${here}`)

  if (request.bearer && origin === undefined) return { type: "bearer" }

  if (request.cookie) {
    if (!ours) return refused(403, `a web UI call must come from ${here}`)

    if (read("sec-fetch-site") !== "same-origin")
      return refused(403, "a web UI call must come from the page itself (Sec-Fetch-Site: same-origin)")

    if (read(PROTOCOL_HEADER) === undefined) return refused(403, `a web UI call must send ${PROTOCOL_HEADER}`)

    return { type: "cookie" }
  }

  if (origin !== undefined) return refused(403, "a request from a browser page (it sent Origin) is refused")

  return refused(401, "invalid bearer token")
}

export const secured = HttpServerResponse.setHeaders(SECURITY)

const text = (body: string, status: number) => HttpServerResponse.text(body, { status })

type Query = Readonly<Record<string, string | ReadonlyArray<string>>>

const param = (query: Query, name: string) => {
  const value = query[name]

  return Predicate.isString(value) ? value : (value?.[0] ?? "")
}

export interface PageRequest {
  readonly method: string
  readonly path: string
  readonly query: Query
  readonly read: Read
  readonly door: Door
  readonly signedIn: boolean
}

const SYSTEMS = ["iPhone", "iPad", "Android", "Windows", "Mac", "Linux"]

const BROWSERS = [
  ["Edg", "Edge"],
  ["Firefox", "Firefox"],
  ["FxiOS", "Firefox"],
  ["CriOS", "Chrome"],
  ["Chrome", "Chrome"],
  ["Safari", "Safari"],
] as const

export const browserName = (userAgent = "") => {
  const browser = BROWSERS.find(([mark]) => userAgent.includes(mark))?.[1] ?? "Browser"
  const system = SYSTEMS.find((name) => userAgent.includes(name))

  return system === undefined ? browser : `${browser} on ${system}`
}

export const withCookie = (door: Door, token: string) =>
  HttpServerResponse.setCookieUnsafe(door.cookie, token, {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    maxAge: Devices.IDLE,
    ...(door.via === "tailscale" && { secure: true }),
  })

const navigation = (request: PageRequest) => {
  const site = request.read("sec-fetch-site")

  return request.method === "GET" && (site === undefined || site === "none" || site === "same-origin")
}

export const page = Effect.fn("Web.page")(function* (
  request: PageRequest,
  devices: Pick<Devices.Interface, "enter" | "spend">,
  assets: WebAssets.Interface,
) {
  const { path, query, door } = request

  if (path === ENTER) {
    if (!navigation(request))
      return secured(text("Open this link in the browser's address bar, as a plain GET navigation.", 403))
    const next = param(query, "next")
    const opened = HttpServerResponse.redirect(nextPattern.test(next) ? next : "/", { status: 303 })

    const code = param(query, "code")

    if (request.signedIn) {
      yield* devices.spend(code, door.via)

      return secured(opened)
    }

    const token = yield* devices.enter(code, browserName(request.read("user-agent")), door.via)

    if (token === undefined)
      return secured(
        text(
          `This link was used or has expired. ${door.via === "local" ? "Open the web UI again from herdr-app or with vibest web." : "Run vibest device add on the computer for a new one."}`,
          403,
        ),
      )

    return secured(withCookie(door, token)(opened))
  }

  if (path.startsWith("/assets/")) {
    const asset = path.slice(1)
    const brotli = /(^|[\s,])br(;|,|$)/.test(request.read("accept-encoding") ?? "")
    const packed = brotli ? yield* assets.read(`${asset}.br`) : Option.none()
    const body = Option.isSome(packed) ? packed : yield* assets.read(asset)
    const encoding = Option.isSome(packed) ? { "content-encoding": "br" } : {}

    return secured(
      Option.match(body, {
        onNone: () => text("Not found", 404),
        onSome: (bytes) =>
          HttpServerResponse.uint8Array(bytes, {
            contentType: contentType(asset),
            headers: { "cache-control": IMMUTABLE, vary: "accept-encoding", ...encoding },
          }),
      }),
    )
  }

  const root =
    /^\/[\w-]+\.\w+$/.test(path) && path !== "/index.html" ? yield* assets.read(path.slice(1)) : Option.none()

  if (Option.isSome(root))
    return secured(
      HttpServerResponse.uint8Array(root.value, {
        contentType: contentType(path),
        headers: { "cache-control": "no-cache" },
      }),
    )

  const index = yield* assets.read("index.html")

  return secured(
    Option.match(index, {
      onNone: () => text("The web UI is not built: run pnpm --filter @vibest/web build", 404),
      onSome: (bytes) =>
        HttpServerResponse.uint8Array(bytes, { contentType: HTML, headers: { "cache-control": "no-cache" } }),
    }),
  )
})
