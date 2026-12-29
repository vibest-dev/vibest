import { assert, describe, it } from "@effect/vitest"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Web } from "@vibest/server/web"
import { WebAssets } from "@vibest/server/web-assets"
import type { WebLogin } from "@vibest/server/web-login"
import { Effect, Option } from "effect"

const host = "127.0.0.1:4100"

const admit = (
  path: string,
  headers: Readonly<Record<string, string | undefined>>,
  facts: { bearer?: boolean; cookie?: boolean } = {},
) =>
  Web.admission({
    method: "GET",
    path,
    host,
    read: (name) => headers[name],
    bearer: facts.bearer ?? false,
    cookie: facts.cookie ?? false,
  })

const page = { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", [PROTOCOL_HEADER]: "1" }

describe("who the TCP listener admits", () => {
  it("a bearer call without Origin, as before", () => {
    assert.strictEqual(admit("/api/session", {}, { bearer: true }).type, "bearer")
    assert.deepInclude(admit("/api/session", { origin: "http://127.0.0.1:4100" }, { bearer: true }), { status: 403 })
    assert.deepInclude(admit("/api/session", {}), { status: 401 })
  })

  it("a cookie call from the page itself, with vibest-protocol and Sec-Fetch-Site: same-origin", () => {
    assert.strictEqual(admit("/api/session", page, { cookie: true }).type, "cookie")
    assert.strictEqual(
      admit("/api/session", { host, "sec-fetch-site": "same-origin", [PROTOCOL_HEADER]: "1" }, { cookie: true }).type,
      "cookie",
    )

    for (const changed of [
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "none" },
      { [PROTOCOL_HEADER]: undefined },
      { host: "localhost:4100" },
      { origin: "http://evil.example" },
    ])
      assert.deepInclude(admit("/api/session", { ...page, ...changed }, { cookie: true }), {
        status: 403,
      })
  })

  it("every GET outside /api and /openapi.json is a page; the API keeps its own rules", () => {
    assert.isTrue(Web.isPage("GET", "/"))
    assert.isTrue(Web.isPage("HEAD", "/p/prj_1/agents/ses_1"))
    assert.isTrue(Web.isPage("GET", "/apis"))
    assert.isFalse(Web.isPage("GET", "/api"))
    assert.isFalse(Web.isPage("GET", "/api/nosuch"))
    assert.isFalse(Web.isPage("GET", "/openapi.json"))
    assert.isFalse(Web.isPage("POST", "/p/prj_1"))
    assert.deepInclude(admit("/api/nosuch", { host }, { cookie: true }), { status: 403 })
  })

  it("pages need the cookie and this Host; /auth/enter needs only the Host, and no bearer enters", () => {
    const navigation = { host, "sec-fetch-site": "none" }
    assert.strictEqual(admit("/", navigation, { cookie: true }).type, "page")
    assert.strictEqual(admit("/auth/enter", navigation).type, "page")
    assert.deepInclude(admit("/", navigation), { status: 401 })
    assert.deepInclude(admit("/auth/enter", navigation, { bearer: true }), { status: 401 })
    assert.deepInclude(admit("/", { host: "evil.example:4100" }, { cookie: true }), { status: 403 })
    assert.deepInclude(admit("/", { host, origin: "http://evil.example" }, { cookie: true }), { status: 403 })
  })
})

const signIn = (valid: string): WebLogin.Interface => ({
  listen: () => Effect.void,
  open: () => Effect.succeed(""),
  enter: (ticket) => Effect.succeed(ticket === valid ? Option.some("c00k1e") : Option.none()),
  admits: () => true,
})

const serve = (
  path: string,
  query: Record<string, string> = {},
  request: { method?: string; headers?: Record<string, string>; login?: WebLogin.Interface } = {},
) =>
  Effect.flatMap(WebAssets.Service, (assets) =>
    Web.page(
      {
        method: request.method ?? "GET",
        path,
        query,
        read: (name) => request.headers?.[name],
        cookie: Web.cookieName(4100),
      },
      request.login ?? signIn("t1"),
      assets,
    ),
  ).pipe(
    Effect.provide(
      WebAssets.testLayer({
        "index.html": "<!doctype html>",
        "assets/app-1a2b.js": "export {}",
        "assets/app-1a2b.js.br": "brotli",
        "manifest.webmanifest": "{}",
        "sw.js": "self",
        "icon-192.png": "png",
      }),
    ),
  )

describe("the pages vibestd serves at the root", () => {
  it.effect("/auth/enter sets the cookie and redirects to next once the ticket is good", () =>
    Effect.gen(function* () {
      const entered = yield* serve("/auth/enter", { ticket: "t1", next: "/p/prj_1" })
      assert.strictEqual(entered.status, 303)
      assert.strictEqual(entered.headers.location, "/p/prj_1")
      const cookie = entered.cookies.cookies["vibest_web_4100"]
      assert.strictEqual(cookie?.value, "c00k1e")
      assert.deepInclude(cookie?.options, { httpOnly: true, sameSite: "strict", path: "/" })

      for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/session"])
        assert.strictEqual((yield* serve("/auth/enter", { ticket: "t1", next })).headers.location, "/")
      assert.strictEqual((yield* serve("/auth/enter", { ticket: "t2", next: "/" })).status, 403)
    }),
  )

  it.effect("/auth/enter refuses HEAD, other methods and cross-site requests without spending the ticket", () =>
    Effect.gen(function* () {
      const spent: Array<string> = []

      const login = {
        ...signIn("t1"),
        enter: (ticket: string) => Effect.sync(() => (spent.push(ticket), Option.some("c"))),
      }

      const enter = { ticket: "t1", next: "/" }

      for (const refused of [
        { method: "HEAD" },
        { method: "POST" },
        { headers: { "sec-fetch-site": "cross-site" } },
        { headers: { "sec-fetch-site": "same-site" } },
      ]) {
        const answer = yield* serve("/auth/enter", enter, { ...refused, login })
        assert.strictEqual(answer.status, 403)
        assert.strictEqual(answer.headers["x-content-type-options"], "nosniff")
      }

      assert.deepStrictEqual(spent, [])

      for (const site of [undefined, "none", "same-origin"])
        assert.strictEqual(
          (yield* serve("/auth/enter", enter, { headers: site === undefined ? {} : { "sec-fetch-site": site }, login }))
            .status,
          303,
        )

      assert.deepStrictEqual(spent, ["t1", "t1", "t1"])
    }),
  )

  it.effect("assets are immutable, the page shell is no-cache, an unknown asset is 404; all carry the CSP", () =>
    Effect.gen(function* () {
      const asset = yield* serve("/assets/app-1a2b.js")
      assert.strictEqual(asset.status, 200)
      assert.strictEqual(asset.headers["cache-control"], "public, max-age=31536000, immutable")
      assert.match(asset.headers["content-type"] ?? "", /^text\/javascript/)

      const shell = yield* serve("/p/prj_1/agents/ses_1")
      assert.strictEqual(shell.status, 200)
      assert.strictEqual(shell.headers["cache-control"], "no-cache")
      assert.match(shell.headers["content-type"] ?? "", /^text\/html/)

      const missing = yield* serve("/assets/gone.js")
      assert.strictEqual(missing.status, 404)

      assert.strictEqual(asset.headers["content-encoding"], undefined)
      const packed = yield* serve("/assets/app-1a2b.js", {}, { headers: { "accept-encoding": "gzip, deflate, br" } })
      assert.strictEqual(packed.headers["content-encoding"], "br")
      assert.strictEqual(packed.headers.vary, "accept-encoding")
      assert.match(packed.headers["content-type"] ?? "", /^text\/javascript/)

      for (const response of [asset, shell, missing]) {
        assert.match(response.headers["content-security-policy"] ?? "", /^default-src 'self'/)
        assert.strictEqual(response.headers["x-content-type-options"], "nosniff")
        assert.strictEqual(response.headers["referrer-policy"], "no-referrer")
      }
    }),
  )

  it.effect("serves the app's root files with their types, no-cache and the CSP; other paths get the page", () =>
    Effect.gen(function* () {
      for (const [path, type] of [
        ["/manifest.webmanifest", /^application\/manifest\+json/],
        ["/sw.js", /^text\/javascript/],
        ["/icon-192.png", /^image\/png/],
      ] as const) {
        const answer = yield* serve(path)
        assert.strictEqual(answer.status, 200)
        assert.match(answer.headers["content-type"] ?? "", type)
        assert.strictEqual(answer.headers["cache-control"], "no-cache")
        assert.match(answer.headers["content-security-policy"] ?? "", /^default-src 'self'/)
      }

      for (const path of ["/nosuch.png", "/index.html", "/p/prj_1"])
        assert.match((yield* serve(path)).headers["content-type"] ?? "", /^text\/html/)
    }),
  )
})
