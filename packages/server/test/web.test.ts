import { assert, describe, it } from "@effect/vitest"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Web } from "@vibest/server/web"
import { WebAssets } from "@vibest/server/web-assets"
import { Effect } from "effect"

const PORT = 4100
const TAILNET = "mini.tail1.ts.net"
const host = `127.0.0.1:${PORT}`

const admit = (
  path: string,
  headers: Readonly<Record<string, string | undefined>>,
  facts: { method?: string; bearer?: boolean; cookie?: boolean } = {},
) => {
  const read = (name: string) => headers[name]

  return Web.admission({
    method: facts.method ?? "GET",
    path,
    port: PORT,
    door: Web.doorOf(read, PORT, TAILNET),
    read,
    bearer: facts.bearer ?? false,
    cookie: facts.cookie ?? false,
  })
}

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

  it("the address Tailscale serves is its own origin, and not one from the internet", () => {
    const far = { "x-forwarded-host": TAILNET, "x-forwarded-for": "100.64.0.7" }
    const call = { ...page, ...far, host: TAILNET, origin: `https://${TAILNET}` }
    assert.strictEqual(admit("/api/session", call, { cookie: true }).type, "cookie")
    assert.strictEqual(admit("/", { ...far, host: `${TAILNET}:443` }, { cookie: true }).type, "page")

    for (const changed of [
      { origin: `http://${host}` },
      { host: `${TAILNET}:8443` },
      { host: "other.tail1.ts.net" },
      { "tailscale-funnel-request": "?1" },
    ])
      assert.deepInclude(admit("/api/session", { ...call, ...changed }, { cookie: true }), { status: 403 })
  })

  it("a call that came through a proxy is not from this computer, whatever Host it names", () => {
    const read = (headers: Record<string, string>) => (name: string) => headers[name]
    assert.isTrue(Web.onLoopback(read({ host })))
    assert.isTrue(Web.onLoopback(read({ host: "localhost:5000" })))
    assert.isFalse(Web.onLoopback(read({ host: TAILNET })))
    assert.isFalse(Web.onLoopback(read({ host, "x-forwarded-host": host })))
    assert.isUndefined(Web.doorOf(read({ host, "x-forwarded-host": host }), PORT, TAILNET))
  })

  it("the phone's sign-in needs no authorization, only an address of ours", () => {
    const path = "/api/experimental/device/sign-in"

    for (const headers of [{ host }, { host: TAILNET }])
      assert.strictEqual(admit(path, headers, { method: "POST" }).type, "sign_in")
    assert.deepInclude(admit(path, { host: "evil.example" }, { method: "POST" }), { status: 403 })
    assert.deepInclude(admit(path, { host, origin: "http://evil.example" }, { method: "POST" }), { status: 403 })
    assert.deepInclude(admit("/api/experimental/device", { host }, { method: "POST" }), { status: 401 })
  })

  it("a browser is named after itself and its system", () => {
    assert.strictEqual(
      Web.browserName(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
      ),
      "Safari on iPhone",
    )
    assert.strictEqual(
      Web.browserName(
        "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
      ),
      "Chrome on Android",
    )
    assert.strictEqual(Web.browserName(), "Browser")
  })

  it("pages need the cookie and this Host; /auth/enter needs only the Host", () => {
    const navigation = { host, "sec-fetch-site": "none" }
    assert.strictEqual(admit("/", navigation, { cookie: true }).type, "page")
    assert.strictEqual(admit("/auth/enter", navigation).type, "page")
    assert.deepInclude(admit("/", navigation), { status: 401 })
    assert.deepInclude(admit("/", { host: "evil.example:4100" }, { cookie: true }), { status: 403 })
    assert.deepInclude(admit("/", { host, origin: "http://evil.example" }, { cookie: true }), { status: 403 })
  })
})

type Login = Parameters<typeof Web.page>[1]

const signIn = (valid: string): Login => ({
  enter: (code) => Effect.succeed(code === valid ? "c00k1e" : undefined),
  spend: () => Effect.void,
})

const serve = (
  path: string,
  query: Record<string, string> = {},
  request: {
    method?: string
    headers?: Record<string, string>
    login?: Login
    door?: Web.Door
    signedIn?: boolean
  } = {},
) =>
  Effect.flatMap(WebAssets.Service, (assets) =>
    Web.page(
      {
        method: request.method ?? "GET",
        path,
        query,
        read: (name) => request.headers?.[name],
        door: request.door ?? { via: "local", origin: `http://${host}`, cookie: "vibest_web_4100" },
        signedIn: request.signedIn ?? false,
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
  it.effect("/auth/enter sets the cookie and redirects to next once the code is good", () =>
    Effect.gen(function* () {
      const entered = yield* serve("/auth/enter", { code: "t1", next: "/p/prj_1" })
      assert.strictEqual(entered.status, 303)
      assert.strictEqual(entered.headers.location, "/p/prj_1")
      const cookie = entered.cookies.cookies["vibest_web_4100"]
      assert.strictEqual(cookie?.value, "c00k1e")
      assert.deepInclude(cookie?.options, { httpOnly: true, sameSite: "strict", path: "/" })
      assert.isUndefined(cookie?.options?.secure)

      const door = { via: "tailscale", origin: `https://${TAILNET}`, cookie: "vibest_web_443" } as const
      const far = yield* serve("/auth/enter", { code: "t1" }, { door })
      assert.strictEqual(far.headers.location, "/")
      assert.isTrue(far.cookies.cookies["vibest_web_443"]?.options?.secure)

      const again = yield* serve("/auth/enter", { code: "t2", next: "/p/prj_1" }, { signedIn: true })
      assert.strictEqual(again.status, 303)
      assert.deepStrictEqual(again.cookies.cookies, {})

      for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/session"])
        assert.strictEqual((yield* serve("/auth/enter", { code: "t1", next })).headers.location, "/")
      assert.strictEqual((yield* serve("/auth/enter", { code: "t2", next: "/" })).status, 403)
    }),
  )

  it.effect("/auth/enter refuses HEAD, other methods and cross-site requests without spending the code", () =>
    Effect.gen(function* () {
      const spent: Array<string> = []

      const login: Login = { ...signIn("t1"), enter: (code) => Effect.sync(() => (spent.push(code), "c")) }

      const enter = { code: "t1", next: "/" }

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
