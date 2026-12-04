import { OutboxItem } from "@vibest/schema/machine"
import { AmbiguousSession, NoSuchSession } from "@vibest/schema/session"
import { Handback } from "@vibest/schema/session-event"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { RemoteHelloSuccess, RemoteSessionSync, RemoteSessionSyncSuccess } from "../payloads.ts"

const RemoteEdges = Schema.Array(
  Schema.Struct({ from: Schema.String, to: Schema.String, remote: Schema.optional(Schema.String) }),
)

export const RemoteGroup = HttpApiGroup.make("server.remote")
  .add(
    HttpApiEndpoint.post("remote.hello", "/api/remote/hello", {
      payload: Schema.Struct({ id: Schema.String, name: Schema.String, callsMe: Schema.String }),
      success: RemoteHelloSuccess,
      error: [Forbidden],
    }).annotateMerge(OpenApi.annotations({ identifier: "remote.hello", summary: "Handshake remote vibestd" })),
  )
  .add(
    HttpApiEndpoint.post("remote.sessionSync", "/api/remote/session/sync", {
      payload: RemoteSessionSync,
      success: RemoteSessionSyncSuccess,
      error: [Forbidden],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "remote.sessionSync",
          summary: "Create or update a session from its machine",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("remote.sessionReconcile", "/api/remote/session/reconcile", {
      payload: Schema.Struct({ sessions: Schema.Array(Schema.String) }),
      success: Schema.Struct({
        retired: Schema.Array(
          Schema.Struct({ session: Schema.String, handback: Handback, kept: Schema.optional(Schema.String) }),
        ),
      }),
      error: [Forbidden],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "remote.sessionReconcile",
          summary: "Retire sessions from the caller that it no longer runs here and hand back what each left",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("remote.outbox", "/api/remote/outbox", {
      success: HttpApiSchema.StreamSse({ data: OutboxItem, keepAlive: "15 seconds" }),
      error: [Forbidden],
    }).annotateMerge(OpenApi.annotations({ identifier: "remote.outbox", summary: "Stream remote outbox" })),
  )
  .add(
    HttpApiEndpoint.post("remote.ack", "/api/remote/ack", {
      payload: Schema.Struct({ ids: Schema.Array(Schema.String) }),
      success: HttpApiSchema.NoContent,
      error: [Forbidden],
    }).annotateMerge(OpenApi.annotations({ identifier: "remote.ack", summary: "Acknowledge remote outbox items" })),
  )
  .add(
    HttpApiEndpoint.post("remote.link", "/api/remote/link", {
      payload: Schema.Struct({ edges: RemoteEdges }),
      success: Schema.Struct({ edges: RemoteEdges }),
      error: [Forbidden, NoSuchSession, AmbiguousSession],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "remote.link", summary: "Link remote sessions" })),
  )
  .add(
    HttpApiEndpoint.post("remote.unlink", "/api/remote/unlink", {
      payload: Schema.Struct({ edges: RemoteEdges }),
      success: Schema.Struct({ edges: RemoteEdges }),
      error: [Forbidden, NoSuchSession, AmbiguousSession],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "remote.unlink", summary: "Unlink remote sessions" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "remote" }))
