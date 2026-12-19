import { assert, describe, it } from "@effect/vitest"
import { asCli, asEntry, client, failureTag } from "@vibest/cli/fakes/rpc-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Effect, Exit } from "effect"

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
        JSON.stringify({ next: "/p/prj_1" }),
      )

      assert.strictEqual(opened.status, 200, opened.body)
      const url = (JSON.parse(opened.body) as { readonly url: string }).url
      assert.isTrue(url.startsWith(`${info.url}/auth/enter?ticket=`), url)
      const enter = url.slice(info.url.length)

      const head = yield* httpRequest(info.port, "HEAD", enter, { host })
      assert.strictEqual(head.status, 403)
      const crossSite = yield* httpRequest(info.port, "GET", enter, { host, "sec-fetch-site": "cross-site" })
      assert.strictEqual(crossSite.status, 403)

      const entered = yield* httpRequest(info.port, "GET", enter, { host, "sec-fetch-site": "none" })
      assert.strictEqual(entered.status, 303, entered.body)
      assert.strictEqual(entered.headers.location, "/p/prj_1")
      const setCookie = entered.headers["set-cookie"]?.[0] ?? ""
      assert.match(setCookie, new RegExp(`^vibest_web_${info.port}=[0-9a-f]{64}; Path=/; HttpOnly; SameSite=Strict$`))
      const cookie = setCookie.split(";")[0]!

      assert.strictEqual((yield* httpRequest(info.port, "GET", enter, { host })).status, 403)

      const shell = yield* httpRequest(info.port, "GET", "/p/prj_1", { host, cookie })
      assert.strictEqual(shell.status, 200)
      assert.strictEqual(shell.headers["cache-control"], "no-cache")
      assert.match(String(shell.headers["content-security-policy"]), /frame-ancestors 'none'/)

      const asset = yield* httpRequest(info.port, "GET", "/assets/app-1a2b.js", { host, cookie })
      assert.strictEqual(asset.status, 200)
      assert.strictEqual(asset.headers["cache-control"], "public, max-age=31536000, immutable")
      assert.strictEqual((yield* httpRequest(info.port, "GET", "/assets/none.js", { host, cookie })).status, 404)

      const signedOut = yield* httpRequest(info.port, "GET", "/", { host })
      assert.strictEqual(signedOut.status, 401)
      const wrongHost = yield* httpRequest(info.port, "GET", "/", { host: "evil.example", cookie })
      assert.strictEqual(wrongHost.status, 403)

      for (const refused of [signedOut, wrongHost]) {
        assert.match(String(refused.headers["content-security-policy"]), /^default-src 'self'/)
        assert.strictEqual(refused.headers["x-content-type-options"], "nosniff")
        assert.strictEqual(refused.headers["referrer-policy"], "no-referrer")
      }

      const otherPort = cookie.replace(`vibest_web_${info.port}=`, "vibest_web_1=")
      assert.strictEqual((yield* httpRequest(info.port, "GET", "/", { host, cookie: otherPort })).status, 401)

      const unknownApi = yield* httpRequest(info.port, "GET", "/api/nosuch", {
        [AUTHORIZATION_HEADER]: bearer(info.token),
        ...protocol,
      })

      assert.strictEqual(unknownApi.status, 404)
      assert.notInclude(unknownApi.body, "<!doctype html>")

      const fromPage = { host, cookie, origin: info.url, "sec-fetch-site": "same-origin", ...protocol }
      const listed = yield* httpRequest(info.port, "GET", "/api/session", fromPage)
      assert.strictEqual(listed.status, 200, listed.body)

      const crossSiteCall = yield* httpRequest(info.port, "GET", "/api/session", {
        ...fromPage,
        "sec-fetch-site": "cross-site",
      })

      assert.strictEqual(crossSiteCall.status, 403)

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

  it.live("/openapi.json answers the schema to a bearer or web UI caller and refuses anyone else", () =>
    Effect.gen(function* () {
      const info = yield* TcpListener.Service
      const host = `127.0.0.1:${info.port}`
      const protocol = { [PROTOCOL_HEADER]: String(PROTOCOL) }

      const schema = yield* httpRequest(info.port, "GET", "/openapi.json", {
        [AUTHORIZATION_HEADER]: bearer(info.token),
      })

      assert.strictEqual(schema.status, 200, schema.body)
      const doc = JSON.parse(schema.body) as { readonly openapi: string; readonly paths: object }
      assert.match(doc.openapi, /^3\./)
      assert.property(doc.paths, "/api/web")

      const opened = yield* httpRequest(
        info.port,
        "POST",
        "/api/web",
        { [AUTHORIZATION_HEADER]: bearer(info.token), ...protocol },
        JSON.stringify({ next: "/" }),
      )

      const enter = (JSON.parse(opened.body) as { readonly url: string }).url.slice(info.url.length)
      const entered = yield* httpRequest(info.port, "GET", enter, { host, "sec-fetch-site": "none" })
      const cookie = (entered.headers["set-cookie"]?.[0] ?? "").split(";")[0]!

      const fromPage = yield* httpRequest(info.port, "GET", "/openapi.json", {
        host,
        cookie,
        origin: info.url,
        "sec-fetch-site": "same-origin",
        ...protocol,
      })

      assert.strictEqual(fromPage.status, 200, fromPage.body)
      assert.strictEqual((yield* httpRequest(info.port, "GET", "/openapi.json", {})).status, 401)

      const wrongToken = yield* httpRequest(info.port, "GET", "/openapi.json", {
        [AUTHORIZATION_HEADER]: bearer("nope"),
      })

      assert.strictEqual(wrongToken.status, 401)
    }).pipe(Effect.provide(servedWithTcp())),
  )

  it.live("over the socket, only the user's CLI may ask for web.open, not an agent session", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const repo = yield* makeRepository
        const raw = yield* client

        const user = yield* (yield* asCli(raw, repo))["server.web"]["web.open"]({ payload: { next: "/" } })
        assert.isTrue(user.url.startsWith(`${info.url}/auth/enter?ticket=`), user.url)

        const agent = yield* (yield* asEntry(raw, repo))["server.web"]
          ["web.open"]({ payload: { next: "/" } })
          .pipe(Effect.exit)

        assert.isTrue(Exit.isFailure(agent))
        assert.strictEqual(failureTag(agent), "Forbidden")
      }),
    ).pipe(Effect.provide(servedWithTcp())),
  )
})
