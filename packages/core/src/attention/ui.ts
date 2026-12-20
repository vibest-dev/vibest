import { Attention } from "@vibest/schema/attention"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Schema } from "effect"

import { AttentionStore } from "./store.ts"

export * as AttentionUi from "./ui.ts"

export type Compiled = { readonly messages: ReadonlyArray<Schema.Json> } | { readonly error: string }

export class Compiler extends Context.Service<Compiler, (source: string) => Effect.Effect<Compiled>>()(
  "@vibest/AttentionUiCompiler",
) {}

export const compilerNode = LayerNode.unbound(Compiler)

export const make = Effect.gen(function* () {
  const compile = yield* Compiler
  const attention = yield* AttentionStore.Service

  const messages = Effect.fn("AttentionUi.messages")(function* (ui: Attention.UI) {
    const compiled = yield* compile(ui.source)

    if ("error" in compiled) return yield* new Attention.InvalidAttention({ message: compiled.error })

    return { type: ui.type, messages: compiled.messages }
  })

  const read = Effect.fn("AttentionUi.read")(function* (projectId: string, ref: string) {
    const item = yield* attention.get(projectId, ref)

    if (item.resolvedAt !== null)
      return yield* new Attention.InvalidAttention({ message: `${item.attentionId} is resolved; its ui is gone` })

    if (item.ui === null) return yield* new Attention.InvalidAttention({ message: `${item.attentionId} has no ui` })

    return yield* messages(item.ui)
  })

  return { messages, read }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/AttentionUi") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [compilerNode, AttentionStore.node] })
