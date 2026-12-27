import http from "node:http"
import type { AddressInfo } from "node:net"

import { UnauthorizedError } from "@modelcontextprotocol/client"
import { Credential } from "@vibest/core/provider/credential"
import type { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Cause, Deferred, Effect, Exit, Option, Predicate } from "effect"
import { describe, expect, it } from "vitest"

import { McpCredential } from "../src/credential.ts"
import { OAuthFlowError } from "../src/errors.ts"
import { Mcp } from "../src/index.ts"
import { McpOAuth } from "../src/oauth.ts"
import { McpSecrets } from "../src/secrets.ts"
import { fakeProcesses, testMcpEnv, withoutSecrets, withTempDirAsync } from "./support.ts"

describe("McpSecrets lazy !command resolver", () => {
  it("never executes !command during fingerprinting, unescapes !!, resolves lazily, and fails closed", async () => {
    const cmd = `!sh -c 'printf "secret-val"'`

    const commands = fakeProcesses((call) =>
      call.args.at(-1)?.includes("exit 1") ? { exitCode: 1 } : { stdout: "secret-val" },
    )

    const fp = McpSecrets.fingerprintSecret({ Authorization: cmd })
    expect(fp).toMatch(/^[0-9a-f]{64}$/)
    expect(commands.calls).toEqual([])

    const escaped = await Effect.runPromise(
      McpSecrets.resolveValue("!!literal-bang", "test").pipe(Effect.provide(withoutSecrets(commands))),
    )

    expect(escaped).toBe("!literal-bang")
    expect(commands.calls).toEqual([])

    const resolved = await Effect.runPromise(
      McpSecrets.resolveValue(cmd, "test").pipe(Effect.provide(withoutSecrets(commands))),
    )

    expect(resolved).toBe("secret-val")
    expect(commands.calls.map((call) => call.args)).toEqual([["-c", `sh -c 'printf "secret-val"'`]])

    const exit = await Effect.runPromiseExit(
      McpSecrets.resolveValue("!sh -c 'exit 1'", "test.fail").pipe(Effect.provide(withoutSecrets(commands))),
    )

    expect(Exit.isFailure(exit)).toBe(true)
  })
})

describe("McpOAuth PKCE 2-step headless flow, origin-locked headers, and 403 insufficient_scope", () => {
  it("completes a pasted-redirect sign-in with DCR & PKCE S256 and enforces state/origin/redirect", async () => {
    await withTempDirAsync("vibest-mcp-sec-", async (vibestHome) => {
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
              const authorize = yield* McpOAuth.makeAuthorizer()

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
              expect(state).toBe("AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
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
    expect(McpOAuth.selectResource("https://resource.example.com/mcp", "https://resource.example.com").toString()).toBe(
      "https://resource.example.com/",
    )
    expect(() => McpOAuth.selectResource("https://resource.example.com/mcp", "https://other.example.com/mcp")).toThrow(
      "does not cover",
    )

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
    const printf = fakeProcesses((call) => ({ stdout: call.args.at(-1)?.replace("printf ", "") ?? "" }))

    await withTempDirAsync("vibest-mcp-sec-", async (vibestHome) => {
      const badUrlExit = await Effect.runPromiseExit(
        Effect.scoped(
          Effect.gen(function* () {
            const authorize = yield* McpOAuth.makeAuthorizer()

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
          ).pipe(Effect.provide(testMcpEnv(vibestHome, printf))),
        )

        expect(seenHeaders.length).toBeGreaterThan(0)
        expect(seenHeaders[0]?.auth).toBe("Bearer resolved-bearer-123")
        expect(seenHeaders[0]?.apiKey).toBe("resolved-key-456")
      } finally {
        mcpServer.close()
      }
    })
  })

  it("refreshes expiring OAuth tokens through discovery and rejects refresh when issuer changes", async () => {
    await withTempDirAsync("vibest-mcp-refresh-", async (vibestHome) => {
      const tokenBodies: Array<string> = []

      const asServer = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1")
        const base = `http://127.0.0.1:${(asServer.address() as AddressInfo).port}`

        if (reqUrl.pathname === "/.well-known/oauth-authorization-server") {
          res.writeHead(200, { "content-type": "application/json" }).end(
            JSON.stringify({
              issuer: base,
              authorization_endpoint: `${base}/authorize`,
              token_endpoint: `${base}/token`,
              response_types_supported: ["code"],
              grant_types_supported: ["authorization_code", "refresh_token"],
              token_endpoint_auth_methods_supported: ["none"],
            }),
          )

          return
        }

        if (reqUrl.pathname === "/token" && req.method === "POST") {
          const chunks: Array<Buffer> = []
          req.on("data", (chunk: Buffer) => chunks.push(chunk))
          req.on("end", () => {
            tokenBodies.push(Buffer.concat(chunks).toString("utf8"))
            res.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({
                access_token: "refreshed-access-tok",
                refresh_token: "refreshed-refresh-tok",
                token_type: "Bearer",
                expires_in: 3600,
              }),
            )
          })

          return
        }

        res.writeHead(404).end()
      })

      await new Promise<void>((resolve) => asServer.listen(0, "127.0.0.1", resolve))
      const base = `http://127.0.0.1:${(asServer.address() as AddressInfo).port}`

      try {
        const result = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const credentials = yield* Credential.Service
              const serverUrl = `${base}/mcp`

              const config: McpSchema.RemoteServerConfig = {
                type: "remote",
                url: serverUrl,
                oauth: { authServerMetadataUrl: `${base}/.well-known/oauth-authorization-server` },
              }

              yield* credentials.create({
                integrationID: McpCredential.integrationID("refresh-demo", serverUrl),
                label: "refresh-demo",
                value: {
                  type: "oauth",
                  methodID: McpCredential.methodID("refresh-demo", serverUrl),
                  access: "stale-access",
                  refresh: "refresh-tok-1",
                  expires: 1,
                  metadata: {
                    clientInfo: { clientId: "dcr-client" },
                    discovery: { authorizationServer: base, resource: serverUrl },
                    issuer: base,
                  },
                },
              })

              const provider = yield* McpOAuth.connectProvider({ server: "refresh-demo", config })
              const refreshedToken = yield* Effect.promise(() => provider.token())

              const mismatchUrl = `${base}/mismatch`

              yield* credentials.create({
                integrationID: McpCredential.integrationID("mismatch-demo", mismatchUrl),
                label: "mismatch-demo",
                value: {
                  type: "oauth",
                  methodID: McpCredential.methodID("mismatch-demo", mismatchUrl),
                  access: "old-access",
                  refresh: "refresh-tok-2",
                  expires: Date.now() + 600_000,
                  metadata: {
                    clientInfo: { clientId: "dcr-client" },
                    discovery: { authorizationServer: base, resource: mismatchUrl },
                    issuer: "http://other-issuer.invalid",
                  },
                },
              })

              const mismatchProvider = yield* McpOAuth.connectProvider({
                server: "mismatch-demo",
                config: {
                  type: "remote",
                  url: mismatchUrl,
                  oauth: { authServerMetadataUrl: `${base}/.well-known/oauth-authorization-server` },
                },
              })

              const mismatchError = yield* Effect.tryPromise({
                try: () =>
                  mismatchProvider.onUnauthorized!({
                    response: new Response(null, { status: 401 }),
                    serverUrl: new URL(mismatchUrl),
                    fetchFn: fetch,
                  }),
                catch: (error) => error,
              }).pipe(Effect.flip)

              return { refreshedToken, mismatchError }
            }),
          ).pipe(Effect.provide(testMcpEnv(vibestHome))),
        )

        expect(result.refreshedToken).toBe("refreshed-access-tok")
        expect(tokenBodies).toHaveLength(1)
        expect(tokenBodies[0]).toContain("grant_type=refresh_token")
        expect(tokenBodies[0]).toContain("refresh_token=refresh-tok-1")
        expect(result.mismatchError).toBeInstanceOf(UnauthorizedError)
      } finally {
        asServer.close()
      }
    })
  })

  it("disconnecting a remote server interrupts in-flight authProvider work bound to its connection scope", async () => {
    await withTempDirAsync("vibest-mcp-disconnect-auth-", async (vibestHome) => {
      let blockNextToken = false
      const tokenStarted = Deferred.makeUnsafe<void>()
      const tokenInterrupted = Deferred.makeUnsafe<void>()

      const spawner = fakeProcesses(() =>
        blockNextToken
          ? Deferred.succeed(tokenStarted, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(tokenInterrupted, undefined).pipe(Effect.asVoid)),
            )
          : { stdout: "tok-1" },
      )

      const mcpServer = http.createServer((req, res) => {
        if (req.method !== "POST") {
          res.writeHead(405).end()

          return
        }

        const chunks: Array<Buffer> = []
        req.on("data", (chunk: Buffer) => chunks.push(chunk))
        req.on("end", () => {
          const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id?: number; method?: string }

          if (msg.method === "initialize") {
            res.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  protocolVersion: "2025-03-26",
                  capabilities: { tools: {} },
                  serverInfo: { name: "remote-auth", version: "1.0.0" },
                },
              }),
            )

            return
          }

          if (msg.method === "tools/list") {
            res.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: { tools: [{ name: "ping", inputSchema: { type: "object" } }] },
              }),
            )

            return
          }

          res.writeHead(202).end()
        })
      })

      await new Promise<void>((resolve) => mcpServer.listen(0, "127.0.0.1", resolve))
      const port = (mcpServer.address() as AddressInfo).port

      try {
        const interruptedBeforeScopeClose = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const rt = yield* Mcp.make()

              yield* rt.add("remote-auth", {
                type: "remote",
                url: `http://127.0.0.1:${port}/mcp`,
                bearerToken: "!printf tok-1",
                protocol: "legacy",
                pool: false,
              })

              yield* rt.connect("remote-auth")
              blockNextToken = true

              yield* Effect.forkScoped(rt.call({ server: "remote-auth", tool: "ping" }).pipe(Effect.ignore))
              yield* Deferred.await(tokenStarted)
              yield* rt.disconnect("remote-auth")

              const waited = yield* Deferred.await(tokenInterrupted).pipe(Effect.timeoutOption("500 millis"))

              return Option.isSome(waited)
            }),
          ).pipe(Effect.provide(testMcpEnv(vibestHome, spawner))),
        )

        expect(interruptedBeforeScopeClose).toBe(true)
      } finally {
        mcpServer.close()
      }
    })
  })
})
