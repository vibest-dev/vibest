export const LEASE_MS = 15_000

const STALE_MS = 2.5 * LEASE_MS

export interface WatchLease {
  readonly owner: string
  readonly at: number
}

export const parseLease = (raw: string): WatchLease | null => {
  if (raw === "") return null

  const lease: Partial<WatchLease> = JSON.parse(raw)

  return lease.owner !== undefined && lease.at !== undefined ? { owner: lease.owner, at: lease.at } : null
}

export type LeaseStep = "take" | "keep" | "yield" | "wait"

export const leaseStep = (lease: WatchLease | null, self: string, owning: boolean, now: number): LeaseStep => {
  const free = lease === null || now - lease.at > STALE_MS

  if (lease !== null && lease.owner === self) return "keep"

  if (free) return "take"

  return owning ? "yield" : "wait"
}
