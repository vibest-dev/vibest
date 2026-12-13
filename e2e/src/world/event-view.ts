export type ViewSession = {
  readonly sessionId: string
  readonly environmentId: string
  readonly projectId: string
  readonly execution?: { readonly outcome: string | null } | null
}

export type ViewStatus = {
  readonly environmentId: string
  readonly sessionId: string
  readonly status: string
  readonly finishedTurns: number | null
}

export type ViewEvent = {
  readonly type: string
  readonly environmentId: string
  readonly data?: {
    readonly session?: ViewSession
    readonly status?: ViewStatus
    readonly sessionId?: string
  }
}

export type ViewLists = { readonly sessions: ReadonlyArray<ViewSession>; readonly statuses: ReadonlyArray<ViewStatus> }

export class EventView {
  readonly sessions = new Map<string, ViewSession>()
  readonly statuses = new Map<string, ViewStatus>()
  held: Array<ViewEvent> | null = null
  read = 0

  constructor(readonly environmentId: string) {}

  arrive(event: ViewEvent): number | null {
    if (event.environmentId !== this.environmentId) return null

    if (event.type === "server.connected") {
      this.held = []
      this.read += 1

      return this.read
    }

    if (this.held === null) this.apply(event)
    else this.held.push(event)

    return null
  }

  answer(read: number, lists: ViewLists): void {
    if (read !== this.read || this.held === null) return

    this.sessions.clear()
    this.statuses.clear()

    for (const session of lists.sessions)
      if (session.environmentId === this.environmentId) this.sessions.set(session.sessionId, session)

    for (const status of lists.statuses)
      if (status.environmentId === this.environmentId) this.statuses.set(status.sessionId, status)

    const held = this.held
    this.held = null

    for (const event of held) this.apply(event)
  }

  apply(event: ViewEvent): void {
    const { session, status, sessionId } = event.data ?? {}

    if (event.type === "session.updated" && session !== undefined) this.sessions.set(session.sessionId, session)

    if (event.type === "session.status" && status !== undefined) this.statuses.set(status.sessionId, status)

    if (event.type === "session.removed" && sessionId !== undefined) {
      this.sessions.delete(sessionId)
      this.statuses.delete(sessionId)
    }
  }
}
