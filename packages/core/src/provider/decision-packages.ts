import { DecisionModelSchema, type DecisionModel } from "@opencode/ai/effect"
import { Predicate, Schema } from "effect"

export * as DecisionPackages from "./decision-packages.ts"

export interface Settings extends Schema.JsonObject {
  baseURL?: string
  provider?: string
  apiKey?: string | false
  headers?: Readonly<Record<string, string>>
  body?: Schema.JsonObject
}

export interface PackageModule {
  readonly model?: unknown
}

export const loaders: ReadonlyMap<string, () => Promise<PackageModule>> = new Map<string, () => Promise<PackageModule>>(
  [
    ["@opencode/ai/providers/baseten/decisions", () => import("@opencode/ai/providers/baseten/decisions")],
    [
      "@opencode/ai/providers/cloudflare-ai-gateway/decisions",
      () => import("@opencode/ai/providers/cloudflare-ai-gateway/decisions"),
    ],
    [
      "@opencode/ai/providers/cloudflare-workers-ai/decisions",
      () => import("@opencode/ai/providers/cloudflare-workers-ai/decisions"),
    ],
    ["@opencode/ai/providers/digitalocean/decisions", () => import("@opencode/ai/providers/digitalocean/decisions")],
    ["@opencode/ai/providers/google/decisions", () => import("@opencode/ai/providers/google/decisions")],
    [
      "@opencode/ai/providers/openai-compatible/decisions",
      () => import("@opencode/ai/providers/openai-compatible/decisions"),
    ],
    ["@opencode/ai/providers/opencode/decisions", () => import("@opencode/ai/providers/opencode/decisions")],
    ["@opencode/ai/providers/openrouter/decisions", () => import("@opencode/ai/providers/openrouter/decisions")],
    ["@opencode/ai/providers/typesafe-ai/decisions", () => import("@opencode/ai/providers/typesafe-ai/decisions")],
    [
      "@opencode/ai/providers/vercel-ai-gateway/decisions",
      () => import("@opencode/ai/providers/vercel-ai-gateway/decisions"),
    ],
  ],
)

const isDecisionModel = Schema.is(DecisionModelSchema)

export const construct = (module: PackageModule, modelID: string, settings: Settings): DecisionModel | undefined => {
  if (!Predicate.isFunction(module.model)) return undefined
  const built: object = module.model(modelID, settings)

  return isDecisionModel(built) ? built : undefined
}

export const BUILDS_OWN_URL: ReadonlySet<string> = new Set([
  "@opencode/ai/providers/cloudflare-ai-gateway/decisions",
  "@opencode/ai/providers/cloudflare-workers-ai/decisions",
])

export const USES_API_KEY: ReadonlySet<string> = new Set(["@opencode/ai/providers/openai-compatible/decisions"])

export const packageName = (value: string) =>
  value.startsWith("@opencode-ai/ai/") ? value.replace("@opencode-ai/", "@opencode/") : value
