import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { nextPattern } from "@vibest/schema/web"
import { Effect, Option, Predicate } from "effect"
import { HttpServerResponse } from "effect/http"

import type { WebAssets } from "./web-assets.ts"
import type { WebLogin } from "./web-login.ts"

export * as Web from "./web.ts"

export const cookieName = (port: number) => `vibest_web_${port}`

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
  | { readonly type: "refused"; readonly status: 401 | 403; readonly message: string }

const refused = (status: 401 | 403, message: string): Admission => ({ type: "refused", status, message })

export const ENTER = "/auth/enter"

const isApi = (path: string) => path === "/api" || path.startsWith("/api/") || path === "/openapi.json"

export const isPage = (method: string, path: string) => (method === "GET" || method === "HEAD") && !isApi(path)

export const admission = (request: {
  readonly method: string
  readonly path: string
  readonly host: string
  readonly read: (name: string) => string | undefined
  readonly bearer: boolean
  readonly cookie: boolean
}): Admission => {
  const { path, host, read } = request
  const origin = read("origin")
  const ours = read("host") === host && (origin === undefined || origin === `http://${host}`)

  if (isPage(request.method, path)) {
    if (!ours) return refused(403, `open the web UI at http://${host}`)

    if (request.cookie || (path === ENTER && !request.bearer)) return { type: "page" }

    return refused(401, "not signed in: open the web UI again from herdr-app or with vibest web")
  }

  if (request.bearer && origin === undefined) return { type: "bearer" }

  if (request.cookie) {
    if (!ours) return refused(403, `a web UI call must come from http://${host}`)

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
  readonly read: (name: string) => string | undefined
  readonly cookie: string
}

const navigation = (request: PageRequest) => {
  const site = request.read("sec-fetch-site")

  return request.method === "GET" && (site === undefined || site === "none" || site === "same-origin")
}

export const page = Effect.fn("Web.page")(function* (
  request: PageRequest,
  login: WebLogin.Interface,
  assets: WebAssets.Interface,
) {
  const { path, query } = request

  if (path === ENTER) {
    if (!navigation(request))
      return secured(text("Open this link in the browser's address bar, as a plain GET navigation.", 403))
    const cookie = yield* login.enter(param(query, "ticket"))

    if (Option.isNone(cookie))
      return secured(
        text("This link was used or has expired. Open the web UI again from herdr-app or with vibest web.", 403),
      )
    const next = param(query, "next")

    return secured(
      HttpServerResponse.redirect(nextPattern.test(next) ? next : "/", { status: 303 }).pipe(
        HttpServerResponse.setCookieUnsafe(request.cookie, cookie.value, {
          httpOnly: true,
          sameSite: "strict",
          path: "/",
        }),
      ),
    )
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
