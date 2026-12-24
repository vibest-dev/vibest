import { shellRefusal } from "../../packages/plugin-builtins/src/guard.ts"
import { PROTOCOL } from "../../packages/schema/src/version.ts"

export interface HookCall {
  readonly at: number
  readonly route: string
  readonly body: string
  readonly denied?: string
}

/** The routes an agent's Vibest plugin calls, with the repository's own rule for shell commands. */
export const fakeVibestd = (home: string) => {
  const calls: Array<HookCall> = []
  let offered = false

  const server = Bun.serve({
    unix: `${home}/vibest.sock`,
    fetch: async (req, self) => {
      self.timeout(req, 0)
      const route = new URL(req.url).pathname
      const body = await req.text()
      const call = { at: Date.now(), route, body: body.slice(0, 500) }

      if (route.endsWith("/guard")) {
        const { tool_name, tool_input } = JSON.parse(body) as { tool_name: string; tool_input: { command?: string } }

        const denied =
          /^(bash|shell)$/i.test(tool_name) && tool_input.command !== undefined
            ? shellRefusal(tool_input.command)
            : undefined

        calls.push({ ...call, ...(denied !== undefined && { denied }) })

        return Response.json(denied === undefined ? {} : { deny: denied })
      }

      calls.push(call)

      if (route.endsWith("/ready")) return Response.json({ processId: 1 })

      if (route === "/api/server/ping") return Response.json({ protocol: PROTOCOL, version: "0.0.0", kind: "local" })

      if (route === "/api/inbox/wait") {
        if (offered) await Bun.sleep(25_000)
        const ready = !offered
        offered = true

        return Response.json({ ready })
      }

      if (route === "/api/inbox/subscribe")
        return new Response(
          new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('data: {"type":"wake"}\n\n')) }),
          { headers: { "content-type": "text/event-stream" } },
        )

      return new Response(null, { status: 204 })
    },
  })

  return { calls, stop: () => server.stop(true) }
}
