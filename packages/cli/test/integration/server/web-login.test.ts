import { assert, describe, it } from "@effect/vitest"
import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Effect } from "effect"

import { httpRequest, servedWithTcp } from "./http-fixture.ts"

describe("the web UI on the TCP listener", () => {
  it.live("web.open's link signs a browser in once; the cookie then reaches pages and the page's own /api calls", () =>
    Effect.gen(function* () {
      const info = yield* TcpListener.Service
      const host = `127.0.0.1:${info.port}`
      const protocol = { [PROTOCOL_HEADER]: String(PROTOCOL) }

      const opened = yield* httpRequest(
        info.port,
        "POST",
        "/api/web",
        { [AUTHORIZATION_HEADER]: bearer(info.token), ...protocol },
        JSON.stringify({ next: "/web/p/prj_1" }),
      )

      assert.strictEqual(opened.status, 200, opened.body)
      const url = (JSON.parse(opened.body) as { readonly url: string }).url
      assert.isTrue(url.startsWith(`${info.url}/web/enter?ticket=`), url)
      const enter = url.slice(info.url.length)

      const entered = yield* httpRequest(info.port, "GET", enter, { host, "sec-fetch-site": "none" })
      assert.strictEqual(entered.status, 303, entered.body)
      assert.strictEqual(entered.headers.location, "/web/p/prj_1")
      const setCookie = entered.headers["set-cookie"]?.[0] ?? ""
      assert.match(setCookie, /^vibest_web=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict$/)
      const cookie = setCookie.split(";")[0]!

      assert.strictEqual((yield* httpRequest(info.port, "GET", enter, { host })).status, 403)

      const shell = yield* httpRequest(info.port, "GET", "/web/p/prj_1", { host, cookie })
      assert.strictEqual(shell.status, 200)
      assert.strictEqual(shell.headers["cache-control"], "no-cache")
      assert.match(String(shell.headers["content-security-policy"]), /frame-ancestors 'none'/)

      const asset = yield* httpRequest(info.port, "GET", "/web/assets/app-1a2b.js", { host, cookie })
      assert.strictEqual(asset.status, 200)
      assert.strictEqual(asset.headers["cache-control"], "public, max-age=31536000, immutable")
      assert.strictEqual((yield* httpRequest(info.port, "GET", "/web/assets/none.js", { host, cookie })).status, 404)

      assert.strictEqual((yield* httpRequest(info.port, "GET", "/web/", { host })).status, 401)
      assert.strictEqual((yield* httpRequest(info.port, "GET", "/web/", { host: "evil.example", cookie })).status, 403)

      const fromPage = { host, cookie, origin: info.url, "sec-fetch-site": "same-origin", ...protocol }
      const listed = yield* httpRequest(info.port, "GET", "/api/session", fromPage)
      assert.strictEqual(listed.status, 200, listed.body)

      const crossSite = yield* httpRequest(info.port, "GET", "/api/session", {
        ...fromPage,
        "sec-fetch-site": "cross-site",
      })

      assert.strictEqual(crossSite.status, 403)

      const noProtocol = yield* httpRequest(info.port, "GET", "/api/session", {
        host,
        cookie,
        "sec-fetch-site": "same-origin",
      })

      assert.strictEqual(noProtocol.status, 403)

      const foreign = yield* httpRequest(info.port, "GET", "/api/session", {
        ...fromPage,
        origin: "http://evil.example",
      })

      assert.strictEqual(foreign.status, 403)
    }).pipe(Effect.provide(servedWithTcp())),
  )
})
