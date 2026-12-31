import { Forbidden } from "@vibest/protocol/errors"
import { DeviceNotFound } from "@vibest/schema/device"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { EndpointNotFound } from "@vibest/schema/error"
import { Effect, Layer, ManagedRuntime, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { describe, expect, it } from "vitest"

import { type Heard, LiveEvents, promiseApi, remoteLayer, VibestClient } from "../src/api.ts"
import { DeviceAddUnsupported, isPushUnsupported, tooOldOf } from "../src/connection-problem.ts"

describe("remote client", () => {
  it("sends every request to the server URL with the bearer token", async () => {
    const seen: { url: string; auth: string | null }[] = []

    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") })

      return new Response(
        JSON.stringify({ environmentId: "00000000-0000-4000-8000-000000000001", data: [], guests: [], cursor: {} }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      )
    }

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    await runtime.runPromise(
      Effect.flatMap(VibestClient, (client) => client["server.environment"]["environment.list"]()),
    )
    await runtime.dispose()

    expect(seen).toEqual([{ url: "http://192.168.1.5:4096/api/environment", auth: "Bearer secret" }])
  })

  it("knows a Vibest that does not have the calls of the chat", async () => {
    const body = Schema.encodeSync(EndpointNotFound)(new EndpointNotFound({ method: "GET", path: "/api/later" }))
    const fetch: typeof globalThis.fetch = async () => Response.json(body, { status: 404 })

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const api = promiseApi(runtime)
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const session = { sessionId: "ses_000000000001TestTestTestTe", environmentId }

    const refusals = await Promise.all(
      [
        api.messages(session.sessionId, environmentId),
        api.inbox(session),
        api.follow(() => undefined, new AbortController().signal, session),
      ].map((call) => call.then(() => null, tooOldOf)),
    )

    await runtime.dispose()

    expect(refusals).toEqual(["host", "host", "host"])
  })

  it("skips a message part and an event it does not know", async () => {
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const text = { type: "text", text: "hello" }

    const page = {
      data: [{ id: "m1", role: "assistant", metadata: { harness: "pi" }, parts: [{ type: "invented", x: 1 }, text] }],
      cursor: {},
    }

    const event = (type: string, data: Readonly<Record<string, string>>) =>
      `data: ${JSON.stringify({ eventId: "evt_00000000000aRelayed0000000", createdAt: 1, environmentId, type, data })}\n\n`

    const fetch: typeof globalThis.fetch = async (input) =>
      /\/api\/event(\?types=session.message.updated&sessionId=ses_000000000001TestTestTestTe)?$/.test(String(input))
        ? new Response(event("project.invented", {}) + event("server.connected", { stream: "s1" }), {
            headers: { "content-type": "text/event-stream" },
          })
        : Response.json(page)

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const read = await promiseApi(runtime).messages("ses_000000000001TestTestTestTe", environmentId)

    const heard = (session?: Heard) =>
      runtime.runPromise(
        Effect.flatMap(LiveEvents, (live) => Stream.runCollect(live.subscribe(session).pipe(Stream.take(1)))),
      )

    const events = [
      ...(await heard()),
      ...(await heard({ sessionId: "ses_000000000001TestTestTestTe", environmentId })),
    ]

    await runtime.dispose()

    expect(read?.data[0]?.parts).toEqual([text])
    expect(events.map((item) => item.type)).toEqual(["server.connected", "server.connected"])
  })

  it("adds a device and turns a 404 of an older Vibest into an upgrade message", async () => {
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const deviceId = "00000000-0000-4000-8000-000000000009"
    const publicKey = "3b".repeat(32)
    const seen: { method: string; url: string; body: string | null }[] = []
    let mode: "ok" | "endpoint-missing" | "plain-404" | "forbidden" = "ok"

    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({
        method: init?.method ?? "GET",
        url: String(input),
        body: init?.body == null ? null : String(init.body),
      })

      if (mode === "endpoint-missing")
        return Response.json(
          Schema.encodeSync(EndpointNotFound)(new EndpointNotFound({ method: "POST", path: "/api/device" })),
          { status: 404 },
        )

      if (mode === "plain-404") return new Response("not found", { status: 404 })

      if (mode === "forbidden")
        return Response.json(
          Schema.encodeSync(Forbidden)(new Forbidden({ method: "device.add", message: "refused" })),
          { status: 403 },
        )

      return Response.json({ deviceId, environmentId, name: "studio" })
    }

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const api = promiseApi(runtime)
    const request = { environmentId, computerName: "studio", publicKey, name: "iPad" }

    const added = await api.addDevice(request)

    const failed = () =>
      api.addDevice(request).then(
        () => null,
        (error: Error) => error,
      )

    mode = "endpoint-missing"
    const missing = await failed()

    mode = "plain-404"
    const plain = await failed()

    mode = "forbidden"
    const refused = await failed()

    await runtime.dispose()

    expect(added).toEqual({ deviceId, environmentId, name: "studio" })
    expect(seen[0]).toEqual({
      method: "POST",
      url: "http://192.168.1.5:4096/api/device",
      body: JSON.stringify({ publicKey, name: "iPad" }),
    })
    expect(missing).toBeInstanceOf(DeviceAddUnsupported)
    expect(missing?.message).toBe("studio needs a newer Vibest. Scan its code instead.")
    expect(plain).toBeInstanceOf(DeviceAddUnsupported)
    expect(plain?.message).toBe("studio needs a newer Vibest. Scan its code instead.")
    expect(refused).not.toBeInstanceOf(DeviceAddUnsupported)
    expect((refused as { _tag?: string })._tag).toBe("Forbidden")
  })

  it("removes a device, ignores one already gone, and surfaces Forbidden", async () => {
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const deviceId = "00000000-0000-4000-8000-000000000009"
    const seen: { method: string; url: string }[] = []
    let mode: "ok" | "missing" | "forbidden" = "ok"

    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({ method: init?.method ?? "GET", url: String(input) })

      if (mode === "missing")
        return Response.json(Schema.encodeSync(DeviceNotFound)(DeviceNotFound.of(EnvironmentId.make(deviceId), [])), {
          status: 404,
        })

      if (mode === "forbidden")
        return Response.json(
          Schema.encodeSync(Forbidden)(new Forbidden({ method: "device.remove", message: "refused" })),
          { status: 403 },
        )

      return Response.json({ deviceId, name: "iPad" })
    }

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const api = promiseApi(runtime)

    await api.removeDevice({ environmentId, deviceId })

    mode = "missing"
    await api.removeDevice({ environmentId, deviceId })

    mode = "forbidden"

    const refused = await api.removeDevice({ environmentId, deviceId }).then(
      () => null,
      (error: Error) => error,
    )

    await runtime.dispose()

    expect(seen).toEqual([
      { method: "DELETE", url: `http://192.168.1.5:4096/api/device/${deviceId}` },
      { method: "DELETE", url: `http://192.168.1.5:4096/api/device/${deviceId}` },
      { method: "DELETE", url: `http://192.168.1.5:4096/api/device/${deviceId}` },
    ])
    expect((refused as { _tag?: string })._tag).toBe("Forbidden")
  })

  it("registers and removes device push tokens, and tells an older Vibest apart from an unknown device", async () => {
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const deviceId = "00000000-0000-4000-8000-000000000009"
    const seen: { method: string; url: string; body: string | null }[] = []
    let mode: "ok" | "endpoint-missing" | "plain-404" | "device-missing" = "ok"

    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({
        method: init?.method ?? "GET",
        url: String(input),
        body: init?.body == null ? null : String(init.body),
      })

      if (mode === "endpoint-missing")
        return Response.json(
          Schema.encodeSync(EndpointNotFound)(
            new EndpointNotFound({ method: "PUT", path: `/api/device/${deviceId}/push` }),
          ),
          { status: 404 },
        )

      if (mode === "plain-404") return new Response("not found", { status: 404 })

      if (mode === "device-missing")
        return Response.json(Schema.encodeSync(DeviceNotFound)(DeviceNotFound.of(EnvironmentId.make(deviceId), [])), {
          status: 404,
        })

      return Response.json({ deviceId, name: "Phone" })
    }

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const api = promiseApi(runtime)
    const input = { environmentId, deviceId, token: "a3f9", publicKey: "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=" }

    await api.setPush(input)
    await api.removePush({ environmentId, deviceId })

    mode = "endpoint-missing"
    const older = await api.setPush(input).then(() => false, isPushUnsupported)

    mode = "plain-404"
    const plain = await api.setPush(input).then(() => false, isPushUnsupported)

    mode = "device-missing"
    const missing = await api.setPush(input).then(() => true, isPushUnsupported)

    await runtime.dispose()

    expect(seen.slice(0, 2)).toEqual([
      {
        method: "PUT",
        url: `http://192.168.1.5:4096/api/device/${deviceId}/push`,
        body: JSON.stringify({ type: "apns", token: input.token, publicKey: input.publicKey }),
      },
      {
        method: "DELETE",
        url: `http://192.168.1.5:4096/api/device/${deviceId}/push`,
        body: null,
      },
    ])
    expect([older, plain, missing]).toEqual([true, true, false])
  })
})
