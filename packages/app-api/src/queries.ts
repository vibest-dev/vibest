import type { QueryClient } from "@tanstack/react-query"
import type { EventStream } from "@vibest/schema/event-stream"
import type { VibestAttention } from "@vibest/state/project-focus"

import type { VibestAutomation } from "./api.ts"

export const attentionKey = (environmentId: string, projectId: string) =>
  ["attention", environmentId, projectId] as const

export const automationsKey = (environmentId: string) => ["automations", environmentId] as const

export const usageKey = (environmentId: string) => ["usage", environmentId] as const

export const issueKey = (environmentId: string, issueId: string) => ["issue", environmentId, issueId] as const

export const sessionKey = (environmentId: string, sessionId: string) => ["session", environmentId, sessionId] as const

export const queueKey = (environmentId: string, sessionId: string) =>
  [...sessionKey(environmentId, sessionId), "queue"] as const

export const requestsKey = (environmentId: string, sessionId: string) =>
  [...sessionKey(environmentId, sessionId), "requests"] as const

export const chatKey = (environmentId: string, sessionId: string) =>
  [...sessionKey(environmentId, sessionId), "chat"] as const

export const issuesKey = (environmentId: string, projectId: string) => ["issues", environmentId, projectId] as const

const withAttention = (list: readonly VibestAttention[], next: VibestAttention): readonly VibestAttention[] => {
  const others = list.filter((each) => each.attentionId !== next.attentionId)

  return next.resolvedAt === null ? [next, ...others] : others
}

const withAutomation = (list: readonly VibestAutomation[], next: VibestAutomation): readonly VibestAutomation[] =>
  list.some((each) => each.automationId === next.automationId)
    ? list.map((each) => (each.automationId === next.automationId ? next : each))
    : [...list, next]

export const invalidateFor =
  (client: QueryClient) =>
  (item: EventStream.Item): void => {
    switch (item.type) {
      case "server.connected":
        client.removeQueries({ queryKey: ["attention", item.environmentId], type: "inactive" })
        client.removeQueries({ queryKey: automationsKey(item.environmentId), type: "inactive" })
        void client.invalidateQueries({ queryKey: ["attention", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["issues", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["issue", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["session", item.environmentId] })
        void client.invalidateQueries({ queryKey: automationsKey(item.environmentId) })
        void client.invalidateQueries({ queryKey: usageKey(item.environmentId) })

        return
      case "attention.updated": {
        const next = { ...item.data.attention, environmentId: item.environmentId }

        client.setQueryData<readonly VibestAttention[]>(
          attentionKey(item.environmentId, next.projectId),
          (list) => list && withAttention(list, next),
        )

        return
      }

      case "automation.updated": {
        const next = { ...item.data.automation, environmentId: item.environmentId }

        client.setQueryData<readonly VibestAutomation[]>(
          automationsKey(item.environmentId),
          (list) => list && withAutomation(list, next),
        )

        return
      }

      case "automation.removed":
        client.setQueryData<readonly VibestAutomation[]>(automationsKey(item.environmentId), (list) =>
          list?.filter((each) => each.automationId !== item.data.automationId),
        )

        return
      case "session.updated":
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.session.sessionId) })
        void client.invalidateQueries({ queryKey: usageKey(item.environmentId) })

        return
      case "session.inbox.enqueued":
      case "session.inbox.delivered":
      case "session.inbox.failed":
      case "session.inbox.dropped":
        void client.invalidateQueries({ queryKey: queueKey(item.environmentId, item.data.sessionId) })

        return
      case "session.request.changed":
        void client.invalidateQueries({ queryKey: requestsKey(item.environmentId, item.data.sessionId) })

        return
      case "session.chat.changed":
        void client.invalidateQueries({ queryKey: chatKey(item.environmentId, item.data.sessionId) })

        return
      case "session.removed":
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.sessionId) })

        return
      default:
    }
  }
