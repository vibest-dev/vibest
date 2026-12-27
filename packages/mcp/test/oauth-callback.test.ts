import http from "node:http"
import type { AddressInfo } from "node:net"

import { Integrations } from "@vibest/core/integration/integration"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { Provider } from "@vibest/core/provider/provider"
import type { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Deferred, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"

import { McpCredential } from "../src/credential.ts"
import { Mcp } from "../src/index.ts"
import * as McpOAuthCallbackNode from "../src/oauth-callback.node.ts"
import { McpOAuthCallback } from "../src/oauth-callback.ts"
import { McpOAuth } from "../src/oauth.ts"
import { McpService } from "../src/service.ts"
import { testMcpEnv, withTempDirAsync } from "./support.ts"

const fakeAuthorizationServer = async () => {
  const tokenBodies: Array<string> = []

  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const path = new URL(req.url ?? "/", base).pathname

    if (path === "/.well-known/oauth-authorization-server") {
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        }),
      )

      return
    }

    if (path === "/register") {
      res
        .writeHead(201, { "content-type": "application/json" })
        .end(JSON.stringify({ client_id: "dcr-client", redirect_uris: ["http://127.0.0.1:4567/callback"] }))

      return
    }

    if (path === "/token") {
      const chunks: Array<Buffer> = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        tokenBodies.push(Buffer.concat(chunks).toString("utf8"))
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            access_token: "loopback-access",
            refresh_token: "loopback-refresh",
            token_type: "Bearer",
          }),
        )
      })

      return
    }

    res.writeHead(401).end()
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))

  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tokenBodies }
}

describe("the OAuth loopback callback", () => {
  it("answers the browser's redirect and hands a matching code to the flow", async () => {
    const received: Array<readonly [string, string | undefined, string]> = []

    const statuses = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const callbacks = yield* McpOAuthCallback.Service

          const listener = yield* callbacks.listen({
            redirectPath: "/callback",
            requestedPort: 0,
            expectedState: "s-1",
            onCallback: (code, iss, host) => Effect.sync(() => received.push([code, iss, host])),
          })

          const at = (query: string) =>
            Effect.promise(() => fetch(`http://127.0.0.1:${listener!.port}/callback?${query}`)).pipe(
              Effect.map((response) => response.status),
            )

          return [yield* at("state=wrong&code=c"), yield* at("state=s-1&code=c-1&iss=https://as")]
        }),
      ).pipe(Effect.provide(McpOAuthCallbackNode.layer)),
    )

    expect(statuses).toEqual([400, 200])
    expect(received).toEqual([["c-1", "https://as", "127.0.0.1"]])
  })

  it("completes sign-in when the callback arrives, without a pasted redirect", async () => {
    await withTempDirAsync("vibest-mcp-loopback-", async (vibestHome) => {
      const as = await fakeAuthorizationServer()

      try {
        const signedIn = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const heard = yield* Deferred.make<McpOAuthCallback.Options>()

              const recording = Layer.succeed(
                McpOAuthCallback.Service,
                McpOAuthCallback.Service.of({
                  listen: (options) => Deferred.succeed(heard, options).pipe(Effect.as({ port: 4567 })),
                }),
              )

              const authorize = yield* McpOAuth.makeAuthorizer().pipe(Effect.provide(recording))

              const config: McpSchema.RemoteServerConfig = {
                type: "remote",
                url: `${as.base}/mcp`,
                oauth: { authServerMetadataUrl: `${as.base}/.well-known/oauth-authorization-server` },
              }

              const started = yield* authorize("loopback-demo", config)
              const authUrl = new URL(started.url)
              expect(authUrl.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4567/callback")

              const options = yield* Deferred.await(heard)
              expect(options.expectedState).toBe(authUrl.searchParams.get("state"))
              yield* options.onCallback("code-7", undefined, "127.0.0.1")

              return yield* started.callback
            }),
          ).pipe(Effect.provide(testMcpEnv(vibestHome))),
        )

        expect(signedIn.access).toBe("loopback-access")
        expect(as.tokenBodies.at(-1)).toContain("code=code-7")
      } finally {
        as.server.close()
      }
    })
  })
  it("releases a fixed callback port when sign-in is cancelled so the next attempt binds it", async () => {
    await withTempDirAsync("vibest-mcp-cancel-port-", async (vibestHome) => {
      const as = await fakeAuthorizationServer()
      const probe = http.createServer()
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
      const port = (probe.address() as AddressInfo).port
      await new Promise<void>((resolve) => probe.close(() => resolve()))

      try {
        const noProvider = Layer.succeed(
          Provider.Service,
          Provider.Service.of({ configured: Effect.succeed({}), definitions: Effect.succeed([]) }),
        )

        const base = Layer.merge(testMcpEnv(vibestHome), McpOAuthCallbackNode.layer)
        const integrationsLayer = Integrations.layer.pipe(Layer.provide(Layer.merge(base, noProvider)))
        const env = McpService.layer().pipe(Layer.provideMerge(Layer.merge(base, integrationsLayer)))

        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const mcp = yield* CoreMcp.Service
              const integrations = yield* Integrations.Service
              const serverUrl = `${as.base}/mcp`

              yield* mcp.add("fixed-port", {
                type: "remote",
                url: serverUrl,
                oauth: {
                  authServerMetadataUrl: `${as.base}/.well-known/oauth-authorization-server`,
                  callbackPort: port,
                },
              })

              const integrationId = McpCredential.integrationID("fixed-port", serverUrl)
              const first = yield* integrations.oauth.connect(integrationId)
              expect(new URL(first.url).searchParams.get("redirect_uri")).toBe(`http://127.0.0.1:${port}/callback`)

              yield* integrations.oauth.cancel({ integrationId, attemptId: first.attemptID })

              const second = yield* integrations.oauth.connect(integrationId)
              const secondAuth = new URL(second.url)
              expect(secondAuth.searchParams.get("redirect_uri")).toBe(`http://127.0.0.1:${port}/callback`)

              const state = secondAuth.searchParams.get("state")

              const response = yield* Effect.promise(() =>
                fetch(`http://127.0.0.1:${port}/callback?state=${encodeURIComponent(state ?? "")}&code=code-second`),
              )

              expect(response.status).toBe(200)
            }),
          ).pipe(Effect.provide(env)),
        )

        expect(as.tokenBodies.at(-1)).toContain("code=code-second")
      } finally {
        as.server.close()
      }
    })
  })

  it("expires an unanswered sign-in after its lifetime and releases its callback port", async () => {
    await withTempDirAsync("vibest-mcp-expire-port-", async (vibestHome) => {
      const as = await fakeAuthorizationServer()
      const probe = http.createServer()
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
      const port = (probe.address() as AddressInfo).port
      await new Promise<void>((resolve) => probe.close(() => resolve()))

      try {
        const noProvider = Layer.succeed(
          Provider.Service,
          Provider.Service.of({ configured: Effect.succeed({}), definitions: Effect.succeed([]) }),
        )

        const base = Layer.merge(testMcpEnv(vibestHome), McpOAuthCallbackNode.layer)
        const integrationsLayer = Integrations.layer.pipe(Layer.provide(Layer.merge(base, noProvider)))

        const env = Layer.merge(
          Mcp.layer().pipe(Layer.provideMerge(Layer.merge(base, integrationsLayer))),
          TestClock.layer(),
        )

        const status = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const mcp = yield* CoreMcp.Service
              const integrations = yield* Integrations.Service
              const serverUrl = `${as.base}/mcp`

              yield* mcp.add("expire-port", {
                type: "remote",
                url: serverUrl,
                oauth: {
                  authServerMetadataUrl: `${as.base}/.well-known/oauth-authorization-server`,
                  callbackPort: port,
                },
              })

              const integrationId = McpCredential.integrationID("expire-port", serverUrl)
              const first = yield* integrations.oauth.connect(integrationId)
              expect(new URL(first.url).searchParams.get("redirect_uri")).toBe(`http://127.0.0.1:${port}/callback`)

              yield* TestClock.adjust("11 minutes")
              const expired = yield* integrations.oauth.status({ integrationId, attemptId: first.attemptID })

              const second = yield* integrations.oauth.connect(integrationId)
              expect(new URL(second.url).searchParams.get("redirect_uri")).toBe(`http://127.0.0.1:${port}/callback`)

              return expired
            }),
          ).pipe(Effect.provide(env)),
        )

        expect(status.status).toBe("expired")
      } finally {
        as.server.close()
      }
    })
  })
})
