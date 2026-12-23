import type { DecisionModel } from "@opencode/ai/effect"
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
    ["@opencode/ai/providers/azure/decisions", () => import("@opencode/ai/providers/azure/decisions")],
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
    ["@opencode/ai/providers/google-vertex/decisions", () => import("@opencode/ai/providers/google-vertex/decisions")],
    ["@opencode/ai/providers/openai/decisions", () => import("@opencode/ai/providers/openai/decisions")],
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

export const construct = (
  module: PackageModule,
  modelID: string,
  settings: Settings,
  isDecisionModel: (built: unknown) => built is DecisionModel,
): DecisionModel | undefined => {
  if (!Predicate.isFunction(module.model)) return undefined
  const built: object = module.model(modelID, settings)

  return isDecisionModel(built) ? built : undefined
}

export const ADDRESS_SETTINGS: ReadonlyMap<string, Readonly<Record<string, ReadonlyArray<string>>>> = new Map<
  string,
  Readonly<Record<string, ReadonlyArray<string>>>
>([
  ["@opencode/ai/providers/azure/decisions", { resourceName: ["AZURE_RESOURCE_NAME"] }],
  [
    "@opencode/ai/providers/cloudflare-ai-gateway/decisions",
    { accountId: ["CLOUDFLARE_ACCOUNT_ID"], gatewayId: ["CLOUDFLARE_GATEWAY_ID"] },
  ],
  ["@opencode/ai/providers/cloudflare-workers-ai/decisions", { accountId: ["CLOUDFLARE_ACCOUNT_ID"] }],
  [
    "@opencode/ai/providers/google-vertex/decisions",
    { location: ["GOOGLE_VERTEX_LOCATION", "GOOGLE_CLOUD_LOCATION", "VERTEX_LOCATION"] },
  ],
])

const MACHINE_CREDENTIALS = "@opencode/ai/providers/google-vertex/decisions"

export const usesMachineCredentials = (name: string) => name === MACHINE_CREDENTIALS

export const withoutKey = (name: string): Settings =>
  usesMachineCredentials(name) ? { location: "global" } : { apiKey: false }

export const packageName = (value: string) =>
  value.startsWith("@opencode-ai/ai/") ? value.replace("@opencode-ai/", "@opencode/") : value
