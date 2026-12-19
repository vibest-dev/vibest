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

  it("pages need the cookie and this Host; /web/enter needs only the Host", () => {
    const navigation = { host, "sec-fetch-site": "none" }
    assert.strictEqual(admit("/web/", navigation, { cookie: true }).type, "page")
    assert.strictEqual(admit("/web/enter", navigation).type, "page")
    assert.deepInclude(admit("/web/", navigation), { status: 401 })
    assert.deepInclude(admit("/web/", { host: "evil.example:4100" }, { cookie: true }), { status: 403 })
    assert.deepInclude(admit("/web/", { host, origin: "http://evil.example" }, { cookie: true }), { status: 403 })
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
  ).pipe(Effect.provide(WebAssets.testLayer({ "index.html": "<!doctype html>", "assets/app-1a2b.js": "export {}" })))

describe("the pages vibestd serves under /web", () => {
  it.effect("/web/enter sets the cookie and redirects to next once the ticket is good", () =>
    Effect.gen(function* () {
      const entered = yield* serve("/web/enter", { ticket: "t1", next: "/web/p/prj_1" })
      assert.strictEqual(entered.status, 303)
      assert.strictEqual(entered.headers.location, "/web/p/prj_1")
      const cookie = entered.cookies.cookies["vibest_web_4100"]
      assert.strictEqual(cookie?.value, "c00k1e")
      assert.deepInclude(cookie?.options, { httpOnly: true, sameSite: "strict", path: "/" })

      assert.strictEqual(
        (yield* serve("/web/enter", { ticket: "t1", next: "https://evil.example" })).headers.location,
        "/web/",
      )
      assert.strictEqual((yield* serve("/web/enter", { ticket: "t2", next: "/web/" })).status, 403)
    }),
  )

  it.effect("/web/enter refuses HEAD, other methods and cross-site requests without spending the ticket", () =>
    Effect.gen(function* () {
      const spent: Array<string> = []

      const login = {
        ...signIn("t1"),
        enter: (ticket: string) => Effect.sync(() => (spent.push(ticket), Option.some("c"))),
      }

      const enter = { ticket: "t1", next: "/web/" }

      for (const refused of [
        { method: "HEAD" },
        { method: "POST" },
        { headers: { "sec-fetch-site": "cross-site" } },
        { headers: { "sec-fetch-site": "same-site" } },
      ]) {
        const answer = yield* serve("/web/enter", enter, { ...refused, login })
        assert.strictEqual(answer.status, 403)
        assert.strictEqual(answer.headers["x-content-type-options"], "nosniff")
      }

      assert.deepStrictEqual(spent, [])

      for (const site of [undefined, "none", "same-origin"])
        assert.strictEqual(
          (yield* serve("/web/enter", enter, { headers: site === undefined ? {} : { "sec-fetch-site": site }, login }))
            .status,
          303,
        )

      assert.deepStrictEqual(spent, ["t1", "t1", "t1"])
    }),
  )

  it.effect("assets are immutable, the page shell is no-cache, an unknown asset is 404; all carry the CSP", () =>
    Effect.gen(function* () {
      const asset = yield* serve("/web/assets/app-1a2b.js")
      assert.strictEqual(asset.status, 200)
      assert.strictEqual(asset.headers["cache-control"], "public, max-age=31536000, immutable")
      assert.match(asset.headers["content-type"] ?? "", /^text\/javascript/)

      const shell = yield* serve("/web/p/prj_1/agents/ses_1")
      assert.strictEqual(shell.status, 200)
      assert.strictEqual(shell.headers["cache-control"], "no-cache")
      assert.match(shell.headers["content-type"] ?? "", /^text\/html/)

      const missing = yield* serve("/web/assets/gone.js")
      assert.strictEqual(missing.status, 404)

      for (const response of [asset, shell, missing]) {
        assert.match(response.headers["content-security-policy"] ?? "", /^default-src 'self'/)
        assert.strictEqual(response.headers["x-content-type-options"], "nosniff")
        assert.strictEqual(response.headers["referrer-policy"], "no-referrer")
      }
    }),
  )
})
