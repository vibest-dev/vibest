import http from "node:http"

import { assert, describe, it } from "@effect/vitest"
import { asCli, asEntry, client } from "@vibest/cli/fakes/rpc-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import type { Device } from "@vibest/schema/device"
import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import type { Tailscale } from "@vibest/server/tailscale"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Effect, Logger } from "effect"

import { httpRequest, servedWithTcp } from "./http-fixture.ts"

const HOST = "mini.tail1.ts.net"
const SIGN_IN = "/api/experimental/device/sign-in"
const protocol = { [PROTOCOL_HEADER]: String(PROTOCOL) }
const far = { host: HOST, "x-forwarded-host": HOST, "x-forwarded-for": "100.64.0.7", "x-forwarded-proto": "https" }

const tailscale = (): Tailscale.Interface => {
  let target: string | undefined

  return {
    name: Effect.succeed(HOST),
    served: () => Effect.sync(() => target),
    serve: (_, to) => Effect.sync(() => void (target = to)),
    off: () => Effect.sync(() => void (target = undefined)),
  }
}

const openEvents = (port: number, headers: http.OutgoingHttpHeaders) =>
  Effect.promise(
    () =>
      new Promise<{ readonly ended: Promise<void> }>((resolve, reject) => {
        http
          .get({ hostname: "127.0.0.1", port, path: "/api/event", headers }, (res) => {
            const ended = new Promise<void>((done) => void res.once("close", done))
            res.once("data", () => resolve({ ended }))
            res.on("error", () => undefined)
          })
          .on("error", reject)
      }),
  )

describe("a phone at the address Tailscale serves", () => {
  it.live("signs in once with the link, reads and listens with its token, and is out as soon as it is removed", () => {
    const logs: Array<unknown> = []

    return Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const raw = yield* client
        const repo = yield* makeRepository
        const user = (yield* asCli(raw, repo))["server.device"]
        const agent = (yield* asEntry(raw, repo))["server.device"]

        for (const refused of [
          agent["experimental.device.add"]({ payload: {} }),
          agent["experimental.device.list"](),
          agent["experimental.device.remove"]({ params: { deviceId: "dev_000000000001TestTestTestTe" as Device.ID } }),
        ])
          assert.strictEqual(
            (yield* Effect.flip(refused as Effect.Effect<unknown, { _tag: string }>))._tag,
            "Forbidden",
          )

        const { url } = yield* user["experimental.device.add"]({ payload: {} })
        const code = new URL(url).searchParams.get("code")!
        assert.isTrue(url.startsWith(`https://${HOST}/auth/enter?code=`), url)

        const signIn = (headers: http.OutgoingHttpHeaders) =>
          httpRequest(info.port, "POST", SIGN_IN, { ...protocol, ...headers }, JSON.stringify({ code, name: "Phone" }))

        const opened = yield* httpRequest(info.port, "GET", `/auth/enter?code=${code}`, far)
        assert.strictEqual(opened.status, 200)
        assert.include(opened.body, `vibest://connect?link=${encodeURIComponent(url)}`)
        assert.isUndefined(opened.headers["set-cookie"])

        assert.strictEqual((yield* signIn({ ...far, host: "evil.example" })).status, 403)
        assert.strictEqual((yield* signIn({ host: `127.0.0.1:${info.port}` })).status, 401)
        const entered = yield* signIn(far)
        assert.strictEqual(entered.status, 200, entered.body)
        const phone = JSON.parse(entered.body) as Device.SignedIn
        const again = yield* signIn(far)
        assert.strictEqual(again.status, 410)
        assert.notInclude(again.body, code)

        const read = (token: string, headers: http.OutgoingHttpHeaders = far) =>
          httpRequest(info.port, "GET", "/api/session", {
            ...protocol,
            ...headers,
            [AUTHORIZATION_HEADER]: bearer(token),
          })

        assert.strictEqual((yield* read(phone.token)).status, 200)
        assert.strictEqual((yield* read(phone.token, { host: `127.0.0.1:${info.port}` })).status, 401)
        assert.strictEqual((yield* read(phone.token, { ...far, origin: "http://evil.example" })).status, 403)
        assert.strictEqual((yield* read(phone.token, { ...far, "tailscale-funnel-request": "?1" })).status, 403)
        assert.strictEqual((yield* read(info.token)).status, 401)
        assert.strictEqual((yield* read(info.token, { ...far, host: `127.0.0.1:${info.port}` })).status, 403)
        assert.strictEqual((yield* read(info.token, { host: HOST })).status, 401)
        assert.strictEqual((yield* read(info.token, { host: `127.0.0.1:${info.port}` })).status, 200)

        const events = yield* openEvents(info.port, {
          ...protocol,
          ...far,
          [AUTHORIZATION_HEADER]: bearer(phone.token),
        })

        assert.deepInclude((yield* user["experimental.device.list"]()).data[0], {
          deviceId: phone.deviceId,
          name: "Phone",
        })
        yield* user["experimental.device.remove"]({ params: { deviceId: phone.deviceId } })
        yield* Effect.promise(() => events.ended)
        assert.strictEqual((yield* read(phone.token)).status, 401)

        const written = JSON.stringify(logs)

        for (const secret of [code, phone.token, info.token]) assert.notInclude(written, secret)
      }),
    ).pipe(
      Effect.provide(servedWithTcp({ tailscale: tailscale() })),
      Effect.provide(Logger.layer([Logger.make((entry) => void logs.push([entry.message, entry.cause.toString()]))])),
    )
  })

  it.live("a browser there gets no page and no call with the cookie of vibest web", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const raw = yield* client
        const caller = yield* asCli(raw, yield* makeRepository)
        yield* caller["server.device"]["experimental.device.add"]({ payload: {} })
        const { url } = yield* caller["server.web"]["web.open"]({ payload: { next: "/" } })
        const local = { host: `127.0.0.1:${info.port}` }
        const entered = yield* httpRequest(info.port, "GET", url.slice(info.url.length), local)
        assert.strictEqual(entered.status, 303, entered.body)
        const cookie = (entered.headers["set-cookie"]?.[0] ?? "").split(";")[0]!
        const call = { ...protocol, cookie, "sec-fetch-site": "same-origin" }

        assert.strictEqual((yield* httpRequest(info.port, "GET", "/api/session", { ...call, ...local })).status, 200)
        assert.strictEqual((yield* httpRequest(info.port, "GET", "/api/session", { ...call, ...far })).status, 401)
        assert.strictEqual((yield* httpRequest(info.port, "GET", "/", { ...call, ...far })).status, 401)
        assert.deepStrictEqual((yield* caller["server.device"]["experimental.device.list"]()).data, [])
      }),
    ).pipe(Effect.provide(servedWithTcp({ tailscale: tailscale() }))),
  )
})
