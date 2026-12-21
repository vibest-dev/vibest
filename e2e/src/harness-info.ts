export type HarnessInfo = {
  harnessId: string
  binary: string
  version?: string
  minVersion?: string
  status:
    | { type: "available" }
    | { type: "missing" | "plugin"; message: string }
    | { type: "outdated"; message: string; update: string[] }
    | { type: "setup"; message: string; setup: string[] }
  listing:
    | { type: "pending" }
    | { type: "listed"; listedAt: number }
    | { type: "failed"; reason: "timeout" | "no_list" | "failed"; message: string; listedAt: number; retryAt: number }
}

export type HarnessModel = { modelId: string; name: string; default: boolean; provider?: string }

export const usable = (info: HarnessInfo | undefined) => info?.status.type === "available"

export const whyNot = (info: HarnessInfo | undefined) =>
  info === undefined || info.status.type === "available" ? null : info.status.message
