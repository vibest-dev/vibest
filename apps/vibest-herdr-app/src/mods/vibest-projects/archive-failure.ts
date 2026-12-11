import type { RefusalReason } from "../../shared/refusal.ts"
import { LOCAL } from "../../shared/vibest-model.ts"

export const archiveFailure = (machine: string): string =>
  `Couldn't archive the project on ${machine === LOCAL ? "this machine" : machine}`

export const archiveOffer = (
  force: boolean,
  refused: { readonly tag: string; readonly reason?: RefusalReason },
): "confirm" | "failure" =>
  !force && refused.tag === "ProjectArchiveRefused" && refused.reason?.type === "live_sessions" ? "confirm" : "failure"
