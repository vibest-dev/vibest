import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { Bus } from "@vibest/core/bus"
import { Integrations } from "@vibest/core/integration/integration"
import { Credential } from "@vibest/core/provider/credential"
import { HostEnv } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { SecretStore } from "@vibest/core/secret/store"
import { Layout } from "@vibest/schema/layout"
import type { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Cause, Effect, Exit, Layer, Option, Predicate, Stream } from "effect"
import { Digest } from "effect/crypto"
import { describe, expect, it } from "vitest"

import { OAuthFlowError } from "../src/errors.ts"
import { Mcp } from "../src/index.ts"
import { McpMetadataCache } from "../src/metadata-cache.ts"
import { McpOAuth } from "../src/oauth.ts"
import { McpPool } from "../src/pool.ts"
import { McpSecrets } from "../src/secrets.ts"

const withTempDirAsync = async <A>(fn: (dir: string) => Promise<A>): Promise<A> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-sec-"))

  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const noopBusLayer = Layer.succeed(
  Bus.Service,
  Bus.Service.of({
    subscribe: () => Effect.die("unused"),
    publish: () => Effect.succeed(undefined as never),
    transaction: (effect) => effect,
    afterCommit: () => Effect.undefined,
    log: () => Stream.empty,
    project: () => Effect.undefined,
    rebuild: Effect.void,
  }),
)

const noIntegrationsLayer = Layer.succeed(
  Integrations.Service,
  Integrations.Service.of({
    register: () => Effect.void,
    list: Effect.die("unused"),
    connectKey: () => Effect.die("unused"),
    oauth: {
      connect: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      complete: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
)

const withoutSecrets = Layer.merge(
  BunServices.layer,
  Layer.succeed(
    Secret.Service,
    Secret.Service.of({
      list: Effect.die("unused"),
      reveal: () => Effect.die("unused"),
      set: () => Effect.die("unused"),
      remove: () => Effect.die("unused"),
      known: Effect.die("unused"),
      redact: (text) => text,
      redactJson: (text) => text,
      resolve: () => Effect.die("unused"),
      read: () => Effect.die("unused"),
      write: () => Effect.die("unused"),
    }),
  ),
)

const testMcpEnv = (vibestHome: string) => {
  const layoutLayer = Layer.effect(Layout, Layout.make(vibestHome)).pipe(Layer.provide(BunServices.layer))
  const base = Layer.mergeAll(BunServices.layer, layoutLayer, noopBusLayer)

  const secrets = Secret.layer.pipe(
    Layer.provideMerge(Credential.layer),
    Layer.provideMerge(SecretStore.layer),
    Layer.provideMerge(Layer.succeed(HostEnv, { drop: () => {} })),
    Layer.provideMerge(Digest.layerWebCrypto),
  )

  return Layer.mergeAll(McpPool.layer(), noIntegrationsLayer, McpMetadataCache.layer(vibestHome)).pipe(
    Layer.provideMerge(secrets),
    Layer.provideMerge(base),
  )
}

describe("McpSecrets lazy !command resolver", () => {
  it("never executes !command during fingerprinting, unescapes !!, resolves lazily, and fails closed", async () => {
    await withTempDirAsync(async (dir) => {
      const marker = path.join(dir, "executed.txt")
      const cmd = `!sh -c 'echo ran > "${marker}"; printf "secret-val"'`

      const fp = McpSecrets.fingerprintSecret({ Authorization: cmd })
      expect(fp).toMatch(/^[0-9a-f]{64}$/)
      expect(fs.existsSync(marker)).toBe(false)

      const escaped = await Effect.runPromise(
        McpSecrets.resolveValue("!!literal-bang", "test").pipe(Effect.provide(withoutSecrets)),
      )

      expect(escaped).toBe("!literal-bang")

      const resolved = await Effect.runPromise(
        McpSecrets.resolveValue(cmd, "test").pipe(Effect.provide(withoutSecrets)),
      )

      expect(resolved).toBe("secret-val")
      expect(fs.existsSync(marker)).toBe(true)

      const exit = await Effect.runPromiseExit(
        McpSecrets.resolveValue("!sh -c 'exit 1'", "test.fail").pipe(Effect.provide(withoutSecrets)),
      )

      expect(Exit.isFailure(exit)).toBe(true)
    })
  })
})

describe("McpOAuth PKCE 2-step headless flow, origin-locked headers, and 403 insufficient_scope", () => {
  it("completes a pasted-redirect sign-in with DCR & PKCE S256 and enforces state/origin/redirect", async () => {
    await withTempDirAsync(async (vibestHome) => {
      let lastTokenBody = ""

      const asServer = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1")
        const base = `http://127.0.0.1:${(asServer.address() as AddressInfo).port}`

        if (reqUrl.pathname === "/.well-known/oauth-authorization-server") {
          res.writeHead(200, { "content-type": "application/json" }).end(
            JSON.stringify({
              issuer: base,
              authorization_endpoint: `${base}/authorize`,
              token_endpoint: `${base}/token`,
              registration_endpoint: `${base}/register`,
              response_types_supported: ["code"],
              grant_types_supported: ["authorization_code", "refresh_token"],
              code_challenge_methods_supported: ["S256"],
              token_endpoint_auth_methods_supported: ["none"],
            }),
          )

          return
        }

        if (reqUrl.pathname === "/register" && req.method === "POST") {
          res
            .writeHead(201, { "content-type": "application/json" })
            .end(JSON.stringify({ client_id: "dcr-client-1", redirect_uris: ["http://127.0.0.1/cb"] }))

          return
        }

        if (reqUrl.pathname === "/token" && req.method === "POST") {
          const chunks: Array<Buffer> = []
          req.on("data", (chunk: Buffer) => chunks.push(chunk))
          req.on("end", () => {
            lastTokenBody = Buffer.concat(chunks).toString("utf8")
            res.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({
                access_token: "oauth-access-xyz",
                refresh_token: "oauth-refresh-xyz",
                token_type: "Bearer",
                expires_in: 3600,
                scope: "read write",
              }),
            )
          })

          return
        }

        res.writeHead(401).end("unauthorized")
      })

      await new Promise<void>((resolve) => asServer.listen(0, "127.0.0.1", resolve))
      const port = (asServer.address() as AddressInfo).port
      const base = `http://127.0.0.1:${port}`

      try {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const authorize = yield* McpOAuth.makeAuthorizer({ enableLoopback: false })

              const config: McpSchema.RemoteServerConfig = {
                type: "remote",
                url: `${base}/mcp`,
                oauth: {
                  authServerMetadataUrl: `${base}/.well-known/oauth-authorization-server`,
                  redirectUri: "http://127.0.0.1/cb",
                },
              }

              const started = yield* authorize("remote-demo", config)
              const authUrl = new URL(started.url)
              const state = authUrl.searchParams.get("state")
              expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256")
              expect(authUrl.searchParams.get("client_id")).toBe("dcr-client-1")

              const badState = yield* Effect.exit(started.submit(`http://127.0.0.1/cb?code=abc&state=wrong-state`))

              expect(Exit.isFailure(badState)).toBe(true)

              yield* started.submit(`http://127.0.0.1/cb?code=auth-code-99&state=${state}`)
              const signedIn = yield* started.callback

              expect(signedIn.access).toBe("oauth-access-xyz")
              expect(signedIn.refresh).toBe("oauth-refresh-xyz")
              expect(signedIn.metadata?.scope).toBe("read write")
              expect(lastTokenBody).toContain("code=auth-code-99")
              expect(lastTokenBody).toContain("code_verifier=")
            }),
          ).pipe(Effect.provide(testMcpEnv(vibestHome))),
        )
      } finally {
        asServer.close()
      }
    })

    const captured: Array<{
      readonly url: string
      readonly hasCustom: boolean
      readonly redirect: string | undefined
    }> = []

    const scoped = McpOAuth.createScopedFetch({
      serverUrl: "https://resource.example.com/mcp",
      customHeaders: { "X-Api-Key": "secret-key" },
      baseFetch: async (input, init) => {
        const headers = new Headers(init?.headers)
        captured.push({
          url: String(input),
          hasCustom: headers.get("X-Api-Key") === "secret-key",
          redirect: init?.redirect,
        })

        return new Response("ok", { status: 200 })
      },
    })

    await scoped("https://resource.example.com/mcp/tools")
    await scoped("https://auth.other-origin.example.com/token")

    expect(captured[0]).toEqual({
      url: "https://resource.example.com/mcp/tools",
      hasCustom: true,
      redirect: "manual",
    })
    expect(captured[1]).toEqual({
      url: "https://auth.other-origin.example.com/token",
      hasCustom: false,
      redirect: "manual",
    })

    const stepUpRes = new Response("forbidden", {
      status: 403,
      headers: { "www-authenticate": 'Bearer error="insufficient_scope", scope="admin:write"' },
    })

    expect(McpOAuth.extractInsufficientScope(stepUpRes)).toBe("admin:write")

    const redirectHops: Array<{
      readonly url: string
      readonly hasCustom: boolean
      readonly hasAuth: boolean
    }> = []

    const redirectFetch = McpOAuth.createScopedFetch({
      serverUrl: "https://resource.example.com/mcp",
      customHeaders: { "X-Api-Key": "secret-key" },
      baseFetch: async (input, init) => {
        const urlStr = String(input)
        const headers = new Headers(init?.headers)
        redirectHops.push({
          url: urlStr,
          hasCustom: headers.get("X-Api-Key") === "secret-key",
          hasAuth: headers.has("authorization"),
        })

        if (urlStr === "https://resource.example.com/start") {
          return new Response(null, { status: 302, headers: { location: "https://resource.example.com/same-origin" } })
        }

        if (urlStr === "https://resource.example.com/same-origin") {
          return new Response(null, { status: 302, headers: { location: "https://cdn.other.example.com/final" } })
        }

        return new Response("redirected-ok", { status: 200 })
      },
    })

    const finalRes = await redirectFetch("https://resource.example.com/start", {
      headers: { authorization: "Bearer tok-123" },
    })

    expect(finalRes.status).toBe(200)
    expect(await finalRes.text()).toBe("redirected-ok")
    expect(redirectHops).toEqual([
      { url: "https://resource.example.com/start", hasCustom: true, hasAuth: true },
      { url: "https://resource.example.com/same-origin", hasCustom: true, hasAuth: true },
      { url: "https://cdn.other.example.com/final", hasCustom: false, hasAuth: false },
    ])
  })

  it("returns typed OAuthFlowError on malformed URLs and resolves !command secrets before HTTP requests", async () => {
    await withTempDirAsync(async (vibestHome) => {
      const badUrlExit = await Effect.runPromiseExit(
        Effect.scoped(
          Effect.gen(function* () {
            const authorize = yield* McpOAuth.makeAuthorizer({ enableLoopback: false })

            return yield* authorize("bad", { type: "remote", url: "not-a-valid-url" })
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome))),
      )

      expect(Exit.isFailure(badUrlExit)).toBe(true)

      if (Exit.isFailure(badUrlExit)) {
        const failure = Cause.findErrorOption(badUrlExit.cause)
        expect(Option.isSome(failure)).toBe(true)

        if (Option.isSome(failure)) {
          expect(failure.value).toBeInstanceOf(OAuthFlowError)
        }
      }

      const seenHeaders: Array<{ readonly auth: string | undefined; readonly apiKey: string | undefined }> = []

      const mcpServer = http.createServer((req, res) => {
        seenHeaders.push({
          auth: Predicate.isString(req.headers.authorization) ? req.headers.authorization : undefined,
          apiKey: Predicate.isString(req.headers["x-api-key"]) ? req.headers["x-api-key"] : undefined,
        })

        res.writeHead(401).end("unauthorized")
      })

      await new Promise<void>((resolve) => mcpServer.listen(0, "127.0.0.1", resolve))
      const port = (mcpServer.address() as AddressInfo).port

      try {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const rt = yield* Mcp.make()

              yield* rt.add("remote-secret", {
                type: "remote",
                url: `http://127.0.0.1:${port}/mcp`,
                bearerToken: "!printf resolved-bearer-123",
                headers: { "X-Api-Key": "!printf resolved-key-456" },
                protocol: "legacy",
              })

              yield* rt.connect("remote-secret")
            }),
          ).pipe(Effect.provide(testMcpEnv(vibestHome))),
        )

        expect(seenHeaders.length).toBeGreaterThan(0)
        expect(seenHeaders[0]?.auth).toBe("Bearer resolved-bearer-123")
        expect(seenHeaders[0]?.apiKey).toBe("resolved-key-456")
      } finally {
        mcpServer.close()
      }
    })
  })
})
