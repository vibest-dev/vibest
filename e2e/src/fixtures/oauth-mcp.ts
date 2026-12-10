import type { Server } from "bun"

const answer = (method: string, protocolVersion: string | undefined) => {
  switch (method) {
    case "initialize":
      return {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake-oauth-mcp", version: "1.0.0" },
      }
    case "tools/list":
      return { tools: [{ name: "whoami", description: "Who is signed in", inputSchema: { type: "object" } }] }
    case "tools/call":
      return { content: [{ type: "text", text: "signed in through OAuth" }] }
    default:
      return {}
  }
}

export const oauthMcpServer = () => {
  const state = {
    access: "",
    refresh: "",
    issued: 0,
    rejectRefresh: false,
    issuer: undefined as string | undefined,
    seen: [] as Array<string>,
  }

  const tokens = () => {
    state.issued += 1
    state.access = `vbe-oauth-access-${state.issued}`
    state.refresh = `vbe-oauth-refresh-${state.issued}`

    return Response.json({
      access_token: state.access,
      refresh_token: state.refresh,
      token_type: "Bearer",
      expires_in: 3600,
    })
  }

  const rpc = async (req: Request, base: string) => {
    if (req.method !== "POST") return new Response(null, { status: 405 })

    if (state.access === "" || req.headers.get("authorization") !== `Bearer ${state.access}`)
      return new Response("unauthorized", {
        status: 401,
        headers: { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` },
      })

    const body = (await req.json()) as { id?: number; method: string; params?: { protocolVersion?: string } }
    state.seen.push(body.method)

    if (body.id === undefined) return new Response(null, { status: 202 })

    return Response.json({ jsonrpc: "2.0", id: body.id, result: answer(body.method, body.params?.protocolVersion) })
  }

  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const url = new URL(req.url)
      const base = `http://127.0.0.1:${server.port}`

      if (
        url.pathname === "/.well-known/oauth-protected-resource" ||
        url.pathname === "/.well-known/oauth-protected-resource/mcp"
      )
        return Response.json({ resource: `${base}/mcp`, authorization_servers: [base] })

      if (url.pathname === "/.well-known/oauth-authorization-server")
        return Response.json({
          issuer: state.issuer ?? base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        })

      if (url.pathname === "/register") {
        const metadata = (await req.json()) as { redirect_uris: Array<string> }

        return Response.json({ client_id: "vbe-client", redirect_uris: metadata.redirect_uris }, { status: 201 })
      }

      if (url.pathname === "/authorize") {
        const back = new URL(url.searchParams.get("redirect_uri") ?? "")
        back.searchParams.set("code", "vbe-code")
        back.searchParams.set("state", url.searchParams.get("state") ?? "")

        return Response.redirect(back.toString(), 302)
      }

      if (url.pathname === "/token") {
        const form = new URLSearchParams(await req.text())

        if (form.get("grant_type") === "refresh_token" && state.rejectRefresh)
          return Response.json({ error: "invalid_grant", error_description: "refresh token revoked" }, { status: 400 })

        return tokens()
      }

      if (url.pathname === "/mcp") return rpc(req, base)

      return new Response("not found", { status: 404 })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    state,
    revoke: () => {
      state.access = "revoked"
      state.rejectRefresh = true
    },
    moveIssuer: () => {
      state.issuer = `http://127.0.0.1:${server.port}/elsewhere`
      state.access = "expired"
    },
    stop: () => server.stop(true),
  }
}
