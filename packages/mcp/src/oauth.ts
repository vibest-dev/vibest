import {
  auth,
  checkResourceAllowed,
  discoverAuthorizationServerMetadata,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  LATEST_PROTOCOL_VERSION,
  OAuthError,
  OAuthErrorCode,
  refreshAuthorization,
  resourceUrlFromServerUrl,
  UnauthorizedError,
  type AuthProvider,
  type FetchLike,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client"
import { OAuthMetadataSchema, OpenIdProviderDiscoveryMetadataSchema } from "@modelcontextprotocol/core"
import type { Integrations } from "@vibest/core/integration/integration"
import { Credential } from "@vibest/core/provider/credential"
import { Secret } from "@vibest/core/secret/secret"
import { messageOf } from "@vibest/schema/error"
import { Mcp } from "@vibest/schema/mcp"
import type { Credential as Schemas } from "@vibest/schema/provider"
import { Clock, Deferred, Duration, Effect, Schema, Scope } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import { McpCredential } from "./credential.ts"
import { OAuthFlowError } from "./errors.ts"
import { startLoopbackListener } from "./oauth-callback.ts"
import { createScopedFetch, loggedFetch, MAX_HTTP_RESPONSE_BYTES } from "./oauth-fetch.ts"
import { McpSecrets } from "./secrets.ts"

export * as McpOAuth from "./oauth.ts"

export { createScopedFetch, loggedFetch, MAX_HTTP_RESPONSE_BYTES }

const REFRESH_AHEAD_MS = Duration.toMillis(Duration.seconds(30))

const PERMANENT_REJECTIONS = new Set<string>([
  OAuthErrorCode.InvalidGrant,
  OAuthErrorCode.InvalidClient,
  OAuthErrorCode.UnauthorizedClient,
])

class RefreshRejected extends Schema.TaggedError<RefreshRejected>()("McpOAuth.RefreshRejected", {
  message: Schema.String,
}) {}

class IssuerChanged extends Schema.TaggedError<IssuerChanged>()("McpOAuth.IssuerChanged", {
  message: Schema.String,
}) {}

const parseUrl = (raw: string, server: string, label: string): Effect.Effect<URL, OAuthFlowError> =>
  Effect.try({
    try: () => new URL(raw),
    catch: () => new OAuthFlowError({ server, message: `Invalid ${label} URL: ${raw}` }),
  })

const resolveRemoteSecrets = (
  server: string,
  config: Mcp.RemoteServerConfig,
): Effect.Effect<Mcp.RemoteServerConfig, OAuthFlowError, ChildProcessSpawner.ChildProcessSpawner | Secret.Service> =>
  McpSecrets.resolveServerConfig(server, config).pipe(
    Effect.flatMap((resolved) =>
      resolved.type === "remote"
        ? Effect.succeed(resolved)
        : Effect.fail(new OAuthFlowError({ server, message: "Expected remote MCP server config" })),
    ),
    Effect.mapError((error) =>
      error instanceof OAuthFlowError ? error : new OAuthFlowError({ server, message: error.message }),
    ),
  )

export const selectResource = (serverUrl: string, resource: string | undefined): URL => {
  const identity = new URL(serverUrl)
  identity.hash = ""

  if (!resource) return identity

  if (!checkResourceAllowed({ requestedResource: identity, configuredResource: resource })) {
    throw new Error(`Protected resource ${resource} does not cover ${identity}`)
  }

  const canonical = new URL(resource)

  if (canonical.origin === identity.origin && canonical.pathname === identity.pathname) return identity

  return canonical
}

export const extractInsufficientScope = (response: Response): string | undefined => {
  if (response.status !== 403) return undefined
  const header = response.headers.get("www-authenticate")

  if (!header) return undefined

  if (!/error\s*=\s*"?insufficient_scope"?/i.test(header)) return undefined
  const scopeMatch = /scope\s*=\s*"([^"]+)"/i.exec(header)

  return scopeMatch?.[1] ?? ""
}

const configuredDiscovery = async (
  config: Mcp.RemoteServerConfig,
  fetchFn: FetchLike,
): Promise<OAuthDiscoveryState | undefined> => {
  const url = config.oauth ? config.oauth.authServerMetadataUrl : undefined

  if (!url) return undefined
  const response = await fetchFn(url, { headers: { accept: "application/json" } })

  if (!response.ok) throw new Error(`HTTP ${response.status} loading OAuth authorization server metadata`)
  const body = await response.json()
  const metadata = OAuthMetadataSchema.safeParse(body).data ?? OpenIdProviderDiscoveryMetadataSchema.parse(body)

  return {
    authorizationServerUrl: metadata.issuer,
    authorizationServerMetadata: metadata,
    resourceMetadata: { resource: resourceUrlFromServerUrl(config.url).toString() },
  }
}

const toCredential = (input: {
  readonly server: string
  readonly serverUrl: string
  readonly tokens: StoredOAuthTokens
  readonly clientInfo?: StoredOAuthClientInformation | undefined
  readonly discovery?: McpCredential.Discovery | undefined
  readonly issuer?: string | undefined
  readonly now: number
}): Schemas.OAuth => ({
  type: "oauth",
  methodID: McpCredential.methodID(input.server, input.serverUrl),
  access: input.tokens.access_token,
  refresh: input.tokens.refresh_token ?? "",
  expires: input.tokens.expires_in === undefined ? 0 : input.now + input.tokens.expires_in * 1000,
  metadata: {
    ...(input.clientInfo !== undefined && {
      clientInfo: {
        clientId: input.clientInfo.client_id,
        ...(input.clientInfo.client_secret !== undefined && { clientSecret: input.clientInfo.client_secret }),
      },
    }),
    ...(input.discovery !== undefined && { discovery: input.discovery }),
    ...(input.issuer !== undefined && { issuer: input.issuer }),
    ...(input.tokens.scope !== undefined && { scope: input.tokens.scope }),
  },
})

const exchangeRefresh = (input: {
  readonly server: string
  readonly config: Mcp.RemoteServerConfig
  readonly fetchFn: FetchLike
  readonly current: Schemas.OAuth
  readonly resourceMetadataUrl: URL | undefined
  readonly now: number
}): Effect.Effect<
  Schemas.OAuth,
  RefreshRejected | IssuerChanged | Error,
  ChildProcessSpawner.ChildProcessSpawner | Secret.Service
> =>
  Effect.gen(function* () {
    const resolvedConfig = yield* resolveRemoteSecrets(input.server, input.config).pipe(
      Effect.mapError((error) => new Error(error.message)),
    )

    return yield* Effect.tryPromise({
      try: async (signal) => {
        const fetchFn: FetchLike = async (url, init) => {
          const response = await input.fetchFn(url, { ...init, signal })

          if (
            init?.method === "POST" &&
            (response.status === 408 || response.status === 429 || response.status >= 500)
          ) {
            throw new Error(`HTTP ${response.status}`)
          }

          return response
        }

        const oauth = resolvedConfig.oauth || undefined
        const metadata = McpCredential.metadataOf(input.current)

        const client: StoredOAuthClientInformation | undefined = oauth?.clientId
          ? {
              client_id: oauth.clientId,
              ...(oauth.clientSecret !== undefined && { client_secret: oauth.clientSecret }),
            }
          : metadata.clientInfo
            ? {
                client_id: metadata.clientInfo.clientId,
                ...(metadata.clientInfo.clientSecret !== undefined && {
                  client_secret: metadata.clientInfo.clientSecret,
                }),
              }
            : undefined

        if (!client) throw new RefreshRejected({ message: "no OAuth client information" })
        const refreshToken = input.current.refresh

        if (refreshToken === "") throw new RefreshRejected({ message: "no refresh token available" })
        const saved = metadata.discovery
        const configured = await configuredDiscovery(resolvedConfig, fetchFn)

        const server =
          configured ??
          (saved
            ? {
                authorizationServerUrl: saved.authorizationServer,
                authorizationServerMetadata: await discoverAuthorizationServerMetadata(saved.authorizationServer, {
                  fetchFn,
                }),
                resourceMetadata: undefined,
              }
            : await discoverOAuthServerInfo(resolvedConfig.url, {
                ...(input.resourceMetadataUrl !== undefined && { resourceMetadataUrl: input.resourceMetadataUrl }),
                fetchFn,
              }))

        const foundIssuer = server.authorizationServerMetadata?.issuer ?? server.authorizationServerUrl
        const savedIssuer = metadata.issuer

        if (
          !oauth?.skipIssuerValidation &&
          savedIssuer !== undefined &&
          foundIssuer.replace(/\/$/, "") !== savedIssuer.replace(/\/$/, "")
        ) {
          throw new IssuerChanged({ message: `issued by ${savedIssuer}, but discovery names ${foundIssuer}` })
        }

        const resource =
          saved?.resource ?? selectResource(resolvedConfig.url, server.resourceMetadata?.resource).toString()

        const tokens = await refreshAuthorization(server.authorizationServerUrl, {
          ...(server.authorizationServerMetadata !== undefined && { metadata: server.authorizationServerMetadata }),
          clientInformation: client,
          refreshToken,
          resource,
          fetchFn,
        })

        return toCredential({
          server: input.server,
          serverUrl: resolvedConfig.url,
          tokens: { refresh_token: refreshToken, ...tokens },
          clientInfo: client,
          issuer: foundIssuer,
          discovery: configured ? undefined : { authorizationServer: server.authorizationServerUrl, resource },
          now: input.now,
        })
      },
      catch: (error) => {
        if (error instanceof RefreshRejected || error instanceof IssuerChanged) return error

        if (error instanceof OAuthError && PERMANENT_REJECTIONS.has(error.code)) {
          return new RefreshRejected({ message: error.message })
        }

        return error instanceof Error ? error : new Error(String(error))
      },
    })
  })

interface PresentedTokenState {
  presented: string | undefined
}

const REFRESH_REJECTED = (error: RefreshRejected | IssuerChanged | Error) => error instanceof RefreshRejected

export const connectProvider = Effect.fn("McpOAuth.connectProvider")(function* (input: {
  readonly server: string
  readonly config: Mcp.RemoteServerConfig
  readonly fetchFn?: FetchLike | undefined
}): Effect.fn.Return<
  AuthProvider,
  never,
  Credential.Service | ChildProcessSpawner.ChildProcessSpawner | Secret.Service | SecureRandom.SecureRandom
> {
  const credentials = yield* Credential.Service
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const secrets = yield* Secret.Service
  const context = yield* Effect.context()
  const run = Effect.runPromiseWith(context)

  if (input.config.bearerToken !== undefined) {
    const rawBearer = input.config.bearerToken

    return {
      token: () =>
        run(
          McpSecrets.resolveValue(rawBearer, `${input.server}.bearerToken`).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.provideService(Secret.Service, secrets),
          ),
        ),
    }
  }

  if (input.config.oauth === false) {
    return { token: async () => undefined }
  }

  const fetchFn =
    input.fetchFn ??
    (yield* loggedFetch({
      server: input.server,
      serverUrl: input.config.url,
      customHeaders: input.config.headers,
    }))

  const state: PresentedTokenState = { presented: undefined }
  const refused = () => new UnauthorizedError(`MCP server "${input.config.url}" requires user authorization`)

  const exchange = (resourceMetadataUrl: URL | undefined, now: number) => (current: Schemas.OAuth) =>
    exchangeRefresh({
      server: input.server,
      config: input.config,
      fetchFn,
      current,
      resourceMetadataUrl,
      now,
    }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Secret.Service, secrets),
    )

  const accessOf = (entry: Schemas.Entry | undefined) =>
    entry?.value.type === "oauth" ? entry.value.access : undefined

  return {
    token: () =>
      run(
        Effect.gen(function* () {
          const entry = yield* McpCredential.active(credentials, input.server, input.config.url)

          if (!entry) {
            state.presented = undefined

            return undefined
          }

          const now = yield* Clock.currentTimeMillis
          const expiring = (value: Schemas.OAuth) => value.expires > 0 && now + REFRESH_AHEAD_MS >= value.expires

          if (
            expiring(entry.value) &&
            entry.value.refresh !== "" &&
            McpCredential.metadataOf(entry.value).discovery !== undefined
          ) {
            state.presented = yield* credentials
              .refresh(entry.id, { stale: expiring, refresh: exchange(undefined, now), rejected: REFRESH_REJECTED })
              .pipe(
                Effect.map(accessOf),
                Effect.orElseSucceed(() => entry.value.access),
              )

            return state.presented
          }

          state.presented = entry.value.access

          return state.presented
        }),
      ),
    onUnauthorized: (contextArg) =>
      run(
        Effect.gen(function* () {
          const rejected = state.presented
          const wwwAuth = extractWWWAuthenticateParams(contextArg.response)
          const now = yield* Clock.currentTimeMillis
          const entry = yield* McpCredential.active(credentials, input.server, input.config.url)

          if (!entry) return yield* Effect.fail(refused())

          const refreshed = yield* credentials
            .refresh(entry.id, {
              stale: (value) => rejected === undefined || value.access === rejected,
              refresh: exchange(wwwAuth.resourceMetadataUrl, now),
              rejected: REFRESH_REJECTED,
            })
            .pipe(
              Effect.catch((error) => {
                if (error instanceof RefreshRejected || error instanceof IssuerChanged) {
                  return Effect.fail(refused())
                }

                return Effect.fail(
                  new OAuthError(
                    OAuthErrorCode.TemporarilyUnavailable,
                    `Could not refresh OAuth token: ${error instanceof OAuthError ? error.code : error instanceof Error ? error.message : String(error)}`,
                  ),
                )
              }),
            )

          if (!accessOf(refreshed)) return yield* Effect.fail(refused())
        }),
      ),
  }
})

interface FlowStoreState {
  tokens: StoredOAuthTokens | undefined
  client: StoredOAuthClientInformation | undefined
  verifier: string | undefined
  discovery: OAuthDiscoveryState | undefined
  authorizationUrl: URL | undefined
}

interface PendingExchange {
  oauthProvider: OAuthClientProvider | undefined
  discovery: OAuthDiscoveryState | undefined
  scope: string | undefined
}

const redirectParts = (server: string, redirect: string) =>
  Effect.gen(function* () {
    const trimmed = redirect.trim()

    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://"))
      return yield* new OAuthFlowError({ server, message: "Paste the full URL the browser was redirected to" })

    const parsed = yield* parseUrl(trimmed, server, "callback")
    const errorParam = parsed.searchParams.get("error_description") ?? parsed.searchParams.get("error")

    if (errorParam) return yield* new OAuthFlowError({ server, message: `Authorization error: ${errorParam}` })

    const code = parsed.searchParams.get("code")

    if (!code) return yield* new OAuthFlowError({ server, message: "Missing authorization code" })

    return {
      code,
      state: parsed.searchParams.get("state") ?? undefined,
      iss: parsed.searchParams.get("iss") ?? undefined,
    }
  })

export const makeAuthorizer = Effect.fn("McpOAuth.makeAuthorizer")(function* (options?: {
  readonly baseFetch?: FetchLike | undefined
  readonly enableLoopback?: boolean | undefined
}) {
  const credentials = yield* Credential.Service
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const secrets = yield* Secret.Service
  const contextFetch = yield* FetchHttpClient.Fetch
  const random = yield* SecureRandom.SecureRandom

  return Effect.fn("McpOAuth.authorize")(function* (
    server: string,
    rawConfig: Mcp.RemoteServerConfig,
  ): Effect.fn.Return<Integrations.OAuthAuthorization, OAuthFlowError, Scope.Scope> {
    if (rawConfig.oauth === false) {
      return yield* new OAuthFlowError({ server, message: "OAuth is disabled for this server" })
    }

    yield* parseUrl(rawConfig.url, server, "server")

    const config = yield* resolveRemoteSecrets(server, rawConfig).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Secret.Service, secrets),
    )

    const oauth = config.oauth || undefined

    const redirectParsed =
      oauth?.redirectUri !== undefined ? yield* parseUrl(oauth.redirectUri, server, "redirect") : undefined

    const fetchFn = yield* loggedFetch({
      server,
      serverUrl: config.url,
      customHeaders: config.headers,
      baseFetch: options?.baseFetch,
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, contextFetch),
      Effect.provideService(SecureRandom.SecureRandom, random),
    )

    const state = Base64Url.encode(yield* random.randomBytes(32))
    const signedIn = yield* Deferred.make<Schemas.OAuth>()

    const storeState: FlowStoreState = {
      tokens: undefined,
      client: undefined,
      verifier: undefined,
      discovery: undefined,
      authorizationUrl: undefined,
    }

    const existing = yield* McpCredential.active(credentials, server, config.url)
    const existingClient = existing === undefined ? undefined : McpCredential.metadataOf(existing.value).clientInfo

    if (existingClient) {
      storeState.client = {
        client_id: existingClient.clientId,
        ...(existingClient.clientSecret !== undefined && { client_secret: existingClient.clientSecret }),
      }
    }

    const staticClient = oauth?.clientId
      ? {
          client_id: oauth.clientId,
          ...(oauth.clientSecret !== undefined && { client_secret: oauth.clientSecret }),
        }
      : undefined

    const flow: PendingExchange = { oauthProvider: undefined, discovery: undefined, scope: undefined }

    const finish = (code: string, iss: string | undefined) =>
      Effect.gen(function* () {
        const oauthProvider = flow.oauthProvider
        const discovery = flow.discovery

        if (oauthProvider === undefined || discovery === undefined || (yield* Deferred.isDone(signedIn)))
          return yield* new OAuthFlowError({ server, message: "OAuth sign-in expired or already completed" })

        yield* Effect.tryPromise({
          try: () =>
            auth(oauthProvider, {
              serverUrl: config.url,
              authorizationCode: code,
              ...(iss !== undefined && { iss }),
              ...(flow.scope !== undefined && { scope: flow.scope }),
              fetchFn,
            }),
          catch: (error) => new OAuthFlowError({ server, message: messageOf(error) }),
        })

        const tokens = storeState.tokens

        if (!tokens) {
          return yield* new OAuthFlowError({ server, message: `MCP server "${server}" did not return OAuth tokens` })
        }

        const issuer = discovery.authorizationServerMetadata?.issuer ?? discovery.authorizationServerUrl
        const resource = selectResource(config.url, discovery.resourceMetadata?.resource).toString()

        yield* Deferred.succeed(
          signedIn,
          toCredential({
            server,
            serverUrl: config.url,
            tokens,
            clientInfo: staticClient ?? storeState.client,
            issuer,
            discovery: oauth?.authServerMetadataUrl
              ? undefined
              : { authorizationServer: discovery.authorizationServerUrl, resource },
            now: yield* Clock.currentTimeMillis,
          }),
        )
      })

    const redirectPath = redirectParsed?.pathname ?? "/callback"
    const callbackHost = { reached: "127.0.0.1" }

    const loopback =
      options?.enableLoopback !== false
        ? yield* Effect.acquireRelease(
            startLoopbackListener({
              redirectPath,
              requestedPort: oauth?.callbackPort ?? (Number(redirectParsed?.port) || 0),
              expectedState: state,
              onCallback: (code, iss, host) => {
                callbackHost.reached = host

                return finish(code, iss)
              },
            }),
            (handle) => Effect.sync(() => handle?.close()),
          )
        : undefined

    const challenge = yield* Effect.tryPromise({
      try: () =>
        fetchFn(config.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 0,
            method: "initialize",
            params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "vibest" } },
          }),
        }).then((res) => extractWWWAuthenticateParams(res)),
      catch: () => undefined,
    }).pipe(
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => ({ resourceMetadataUrl: undefined, scope: undefined })),
    )

    const discovery = yield* Effect.tryPromise({
      try: async () =>
        (await configuredDiscovery(config, fetchFn)) ??
        discoverOAuthServerInfo(config.url, {
          ...(challenge.resourceMetadataUrl !== undefined && { resourceMetadataUrl: challenge.resourceMetadataUrl }),
          fetchFn,
        }),
      catch: (error) => new OAuthFlowError({ server, message: messageOf(error) }),
    })

    storeState.discovery = {
      ...discovery,
      ...(challenge.resourceMetadataUrl !== undefined && {
        resourceMetadataUrl: challenge.resourceMetadataUrl.toString(),
      }),
    }

    const useCimd =
      !oauth?.clientId &&
      !oauth?.redirectUri &&
      Boolean(oauth?.clientMetadataUrl) &&
      discovery.authorizationServerMetadata?.client_id_metadata_document_supported === true &&
      (discovery.authorizationServerMetadata?.token_endpoint_auth_methods_supported?.includes("none") ?? false)

    const loopbackUrl = (host: string) =>
      loopback !== undefined ? `http://${host}:${loopback.port}${redirectPath}` : `http://${host}:0/callback`

    const redirectUrlFor = () => oauth?.redirectUri ?? loopbackUrl(callbackHost.reached)

    const redirectUris =
      oauth?.redirectUri !== undefined ? [oauth.redirectUri] : [loopbackUrl("127.0.0.1"), loopbackUrl("localhost")]

    const oauthProvider: OAuthClientProvider = {
      get redirectUrl() {
        return redirectUrlFor()
      },
      discoveryState: async () => storeState.discovery,
      saveDiscoveryState: (next) => {
        storeState.discovery = next
      },
      validateResourceURL: async (_serverUrl, resource) => selectResource(config.url, resource),
      ...(useCimd && oauth?.clientMetadataUrl !== undefined && { clientMetadataUrl: oauth.clientMetadataUrl }),
      state: () => state,
      clientMetadata: {
        redirect_uris: redirectUris,
        client_name: "vibest",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: staticClient?.client_secret ? "client_secret_post" : "none",
        ...(oauth?.scope !== undefined && { scope: oauth.scope }),
      },
      clientInformation: async () => staticClient ?? storeState.client,
      saveClientInformation: async (info) => {
        storeState.client = info
      },
      tokens: async () => storeState.tokens,
      saveTokens: async (tokens) => {
        storeState.tokens = tokens
      },
      redirectToAuthorization: (url) => {
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          throw new Error(`Unsupported OAuth authorization URL protocol: ${url.protocol}`)
        }

        if (oauth?.authorizationParams) {
          for (const [k, v] of Object.entries(oauth.authorizationParams)) {
            url.searchParams.set(k, v)
          }
        }

        storeState.authorizationUrl = url
      },
      saveCodeVerifier: async (verifier) => {
        storeState.verifier = verifier
      },
      codeVerifier: async () => {
        if (!storeState.verifier) throw new Error("Missing PKCE code verifier")

        return storeState.verifier
      },
    }

    const effectiveScope = oauth?.scope ?? challenge.scope

    yield* Effect.tryPromise({
      try: () =>
        auth(oauthProvider, {
          serverUrl: config.url,
          ...(effectiveScope !== undefined && { scope: effectiveScope }),
          fetchFn,
        }),
      catch: (error) => new OAuthFlowError({ server, message: messageOf(error) }),
    })

    if (!storeState.authorizationUrl) {
      return yield* new OAuthFlowError({
        server,
        message: `MCP server "${server}" did not produce an authorization URL`,
      })
    }

    flow.oauthProvider = oauthProvider
    flow.discovery = discovery
    flow.scope = effectiveScope

    return {
      url: storeState.authorizationUrl.toString(),
      instructions:
        loopback === undefined
          ? "Open the URL to sign in, then paste the URL the browser was redirected to."
          : "Open the URL to sign in. If the browser cannot reach this machine, paste the URL it was redirected to.",
      callback: Deferred.await(signedIn),
      submit: (redirect: string) =>
        Effect.gen(function* () {
          const parts = yield* redirectParts(server, redirect)

          if (parts.state !== state) return yield* new OAuthFlowError({ server, message: "OAuth state mismatch" })

          yield* finish(parts.code, parts.iss)
        }),
    }
  })
})
