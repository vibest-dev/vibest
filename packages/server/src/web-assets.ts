import { PlatformNode } from "@vibest/core/effect/platform"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option } from "effect"

export * as WebAssets from "./web-assets.ts"

export interface Interface {
  readonly read: (path: string) => Effect.Effect<Option.Option<Uint8Array>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/server/WebAssets") {}

export const files = (list: () => Readonly<Record<string, string>>) =>
  Layer.effect(
    Service,
    Effect.map(FileSystem.FileSystem, (fs) => {
      const paths = list()

      return Service.of({
        read: (path) =>
          Object.hasOwn(paths, path)
            ? fs.readFile(paths[path]!).pipe(
                Effect.map(Option.some),
                Effect.orElseSucceed(() => Option.none()),
              )
            : Effect.succeed(Option.none()),
      })
    }),
  )

export const filesNode = (list: () => Readonly<Record<string, string>>) =>
  LayerNode.make({ service: Service, layer: files(list), deps: [PlatformNode.fileSystem] })

const textEncoder = new TextEncoder()

export const testLayer = (contents: Readonly<Record<string, string>>) =>
  Layer.succeed(
    Service,
    Service.of({
      read: (path) =>
        Effect.succeed(Object.hasOwn(contents, path) ? Option.some(textEncoder.encode(contents[path])) : Option.none()),
    }),
  )

export const node = LayerNode.unbound(Service)
