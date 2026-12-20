import { Layout } from "@vibest/schema/layout"
import { Location as LocationSchema, LocationNotFound } from "@vibest/schema/location"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { PlatformNode } from "./effect/platform.ts"
import { ProjectStore } from "./project/store.ts"
import { SessionStore } from "./session/store.ts"

export * as Location from "./location.ts"

export interface Resolved {
  readonly info: LocationSchema.Info
  readonly projectId: string
  readonly directory: string
}

export interface Interface {
  readonly resolve: (ref: LocationSchema.Ref | undefined) => Effect.Effect<Resolved, LocationNotFound>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Location") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const projects = yield* ProjectStore.Service
    const sessions = yield* SessionStore.Service
    const layout = yield* Layout

    const project = (projectId: string) =>
      Effect.flatMap(projects.projectDirectory(projectId), (directory) =>
        directory === undefined ? Effect.fail(new LocationNotFound({ projectId })) : Effect.succeed(directory),
      )

    return Service.of({
      resolve: Effect.fn("Location.resolve")(function* (ref) {
        if (ref === undefined) return yield* new LocationNotFound({})

        if (ref.type === "session") {
          const directory = yield* sessions.sessionDirectory(ref.sessionId)
          const projectId = yield* sessions.projectOfSession(ref.sessionId)

          if (!directory || projectId === undefined) return yield* new LocationNotFound({ sessionId: ref.sessionId })

          return { info: { ...ref, directory }, projectId, directory }
        }

        const repository = yield* project(ref.projectId)
        const directory = ref.type === "project" ? repository : layout.project(ref.projectId)

        return { info: { ...ref, directory }, projectId: ref.projectId, directory }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [ProjectStore.node, SessionStore.node, PlatformNode.layout],
})
