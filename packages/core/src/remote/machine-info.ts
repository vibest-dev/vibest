import type { Machine, MachineKind, MachineNote, MachineStatus } from "@vibest/schema/machine"
import type { Status as RuntimeStatus } from "@vibest/schema/runtime"

import type { MachineRow } from "./sql.ts"

export * as MachineInfo from "./machine-info.ts"

export interface State {
  readonly row: MachineRow
  readonly status: MachineStatus
  readonly why?: string | undefined
  readonly version?: string | undefined
  readonly kind?: MachineKind | undefined
}

export interface View {
  readonly as?: string | undefined
  readonly note?: string | undefined
}

export const info = (state: State): Machine.Info => ({
  name: state.row.name,
  machineId: state.row.machineId,
  target: { type: "ssh", destination: state.row.target },
  status: state.status,
  ...(state.why !== undefined && state.status !== "connected" && { why: state.why }),
  ...(state.kind !== undefined && { kind: state.kind }),
  ...(state.status === "connected" && state.version !== undefined && { version: state.version }),
})

export const shown = (runtime: string, view: View): Machine.Shown => ({
  runtime,
  visible: view.note === undefined,
  ...(view.as !== undefined && { as: view.as }),
  ...(view.note !== undefined && { note: view.note }),
})

export const listed = (
  machine: Machine.Info,
  runtimes: ReadonlyArray<RuntimeStatus>,
  here: ReadonlyArray<Machine.Shown>,
  notes: ReadonlyArray<MachineNote & { readonly at: number }>,
): Machine.Info => ({ ...machine, runtimes, here, notes })
