import type { QueryClient } from "@tanstack/react-query"
import type { EventStream } from "@vibest/schema/event-stream"

export const attentionKey = (environmentId: string, projectId: string) =>
  ["attention", environmentId, projectId] as const

export const automationsKey = (environmentId: string) => ["automations", environmentId] as const

export const issueKey = (environmentId: string, issueId: string) => ["issue", environmentId, issueId] as const

export const sessionKey = (environmentId: string, sessionId: string) => ["session", environmentId, sessionId] as const

export const issuesKey = (environmentId: string, projectId: string) => ["issues", environmentId, projectId] as const

export const invalidateFor =
  (client: QueryClient) =>
  (item: EventStream.Item): void => {
    switch (item.type) {
      case "server.connected":
        void client.invalidateQueries({ queryKey: ["attention", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["issues", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["issue", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["session", item.environmentId] })
        void client.invalidateQueries({ queryKey: automationsKey(item.environmentId) })

        return
      case "project.updated":
        void client.invalidateQueries({ queryKey: attentionKey(item.environmentId, item.data.project.projectId) })

        return
      case "session.updated":
        void client.invalidateQueries({ queryKey: attentionKey(item.environmentId, item.data.session.projectId) })
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.session.sessionId) })

        return
      case "session.removed":
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.sessionId) })

        return
      default:
    }
  }
