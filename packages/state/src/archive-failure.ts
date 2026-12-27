export const archiveFailure = (label: string | null): string =>
  `Couldn't archive the project on ${label ?? "this computer"}`

export const archiveOffer = (
  force: boolean,
  refused: { readonly tag: string; readonly reason?: { readonly type?: string | undefined } | undefined },
): "confirm" | "failure" =>
  !force && refused.tag === "ProjectArchiveRefused" && refused.reason?.type === "live_sessions" ? "confirm" : "failure"
