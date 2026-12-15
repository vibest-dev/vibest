import type { RefusalReason } from "../../shared/refusal.ts"

export const archiveFailure = (label: string | null): string =>
  `Couldn't archive the project on ${label ?? "this machine"}`

export const archiveOffer = (
  force: boolean,
  refused: { readonly tag: string; readonly reason?: RefusalReason },
): "confirm" | "failure" =>
  !force && refused.tag === "ProjectArchiveRefused" && refused.reason?.type === "live_sessions" ? "confirm" : "failure"
