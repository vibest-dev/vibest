import type { Environment, EnvironmentKind, EnvironmentNote, EnvironmentStatus } from "@vibest/schema/environment"
import type { Status as RuntimeStatus } from "@vibest/schema/runtime"

import type { EnvironmentRow } from "./sql.ts"

export * as EnvironmentInfo from "./environment-info.ts"

export interface State {
  readonly row: EnvironmentRow
  readonly status: EnvironmentStatus
  readonly why?: string | undefined
  readonly version?: string | undefined
  readonly kind?: EnvironmentKind | undefined
}

export interface View {
  readonly as?: string | undefined
  readonly note?: string | undefined
}

export const info = (state: State): Environment.Info => ({
  name: state.row.name,
  environmentId: state.row.environmentId,
  target: state.row.address.type === "ssh" ? state.row.address : { type: "iroh" },
  status: state.status,
  ...(state.why !== undefined && state.status !== "connected" && { why: state.why }),
  ...(state.kind !== undefined && { kind: state.kind }),
  ...(state.status === "connected" && state.version !== undefined && { version: state.version }),
})

export const shown = (runtime: string, view: View): Environment.Shown => ({
  runtime,
  visible: view.note === undefined,
  ...(view.as !== undefined && { as: view.as }),
  ...(view.note !== undefined && { note: view.note }),
})

export const listed = (
  environment: Environment.Info,
  runtimes: ReadonlyArray<RuntimeStatus>,
  here: ReadonlyArray<Environment.Shown>,
  notes: ReadonlyArray<EnvironmentNote & { readonly at: number }>,
): Environment.Info => ({ ...environment, runtimes, here, notes })
