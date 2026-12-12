import type { AgentStatus } from "@vibest/schema/session"

const settled = {
  idle: true,
  working: false,
  blocked: false,
  unseen_turn: true,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

const isStatus = (status: string): status is AgentStatus => status in settled

export const turnSettled = (status: string | undefined): boolean =>
  status !== undefined && isStatus(status) && settled[status]
