export const LOCAL = "local"

export type Activity = "blocked" | "working" | "done" | "idle"

export interface Repository {
  readonly path: string
  readonly identity: string | null
}

export interface VibestProject {
  readonly id: string
  readonly machine: string
  readonly directory: string
  readonly activity: Activity
  readonly repositories: readonly Repository[]
  readonly changedAt: number
}

export interface VibestSession {
  readonly id: string
  readonly projectId: string
  readonly machine: string
  readonly parentId: string | null
  readonly name: string
  readonly agent: string
  readonly harness: string
  readonly status: string
  readonly branch: string
  readonly terminal: string | null
  readonly lastActive: number | null
  readonly finished: number | null
  readonly to: readonly string[]
}

export interface VibestMachine {
  readonly name: string
  readonly state: string
  readonly reason: string
}

export interface VibestState {
  readonly projects: readonly VibestProject[]
  readonly sessions: readonly VibestSession[]
  readonly machines: readonly VibestMachine[]
  readonly note: string
}

const RANK = { blocked: 4, working: 3, done: 2, idle: 1 } as const satisfies Record<Activity, number>

export const loudest = (activities: readonly Activity[]): Activity =>
  activities.reduce((best, activity) => (RANK[activity] > RANK[best] ? activity : best), "idle")

export const isBusy = (status: string): boolean => status === "working" || status === "blocked"
