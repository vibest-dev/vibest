import type { QueryClient } from "@tanstack/react-query"
import type { EventStream } from "@vibest/schema/event-stream"
import type { Session } from "@vibest/schema/session"
import type { VibestAttention } from "@vibest/state/project-focus"

import type { VibestAutomation } from "./api.ts"

export const attentionKey = (environmentId: string) => ["attention", environmentId] as const

export const automationsKey = (environmentId: string) => ["automations", environmentId] as const

export const usageKey = (environmentId: string) => ["usage", environmentId] as const

export const issueKey = (environmentId: string, issueId: string) => ["issue", environmentId, issueId] as const

export const sessionKey = (environmentId: string, sessionId: string) => ["session", environmentId, sessionId] as const

export const endedKey = (environmentId: string) => ["ended", environmentId] as const

export const issuesKey = (environmentId: string, projectId: string) => ["issues", environmentId, projectId] as const

export const modelsKey = (environmentId: string, harness: string, provider: string | null) =>
  ["models", environmentId, harness, provider] as const

export const usedKey = (environmentId: string, sessionId: string) => ["used", environmentId, sessionId] as const

export const commandsKey = (environmentId: string, sessionId: string) => ["commands", environmentId, sessionId] as const

export const changesKey = (environmentId: string, sessionId: string) => ["changes", environmentId, sessionId] as const

export const permissionsKey = (environmentId: string, sessionId: string) =>
  ["permissions", environmentId, sessionId] as const

export const formsKey = (environmentId: string, sessionId: string) => ["forms", environmentId, sessionId] as const

const withAttention = (list: readonly VibestAttention[], next: VibestAttention): readonly VibestAttention[] => {
  const others = list.filter((each) => each.attentionId !== next.attentionId)

  return next.resolvedAt === null ? [next, ...others] : others
}

const withEnded = (list: readonly Session.Info[], next: Session.Info): readonly Session.Info[] => {
  const others = list.filter((each) => each.sessionId !== next.sessionId)

  return next.state === "stopped" || others.length < list.length ? [...others, next] : list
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
        client.removeQueries({ queryKey: attentionKey(item.environmentId), type: "inactive" })
        client.removeQueries({ queryKey: automationsKey(item.environmentId), type: "inactive" })
        void client.invalidateQueries({ queryKey: attentionKey(item.environmentId) })
        void client.invalidateQueries({ queryKey: ["issues", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["issue", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["session", item.environmentId] })
        void client.invalidateQueries({ queryKey: endedKey(item.environmentId) })
        void client.invalidateQueries({ queryKey: ["permissions", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["forms", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["used", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["commands", item.environmentId] })
        void client.invalidateQueries({ queryKey: ["models", item.environmentId] })
        void client.invalidateQueries({ queryKey: automationsKey(item.environmentId) })
        void client.invalidateQueries({ queryKey: usageKey(item.environmentId) })

        return
      case "attention.updated": {
        const next = { ...item.data.attention, environmentId: item.environmentId }

        client.setQueryData<readonly VibestAttention[]>(
          attentionKey(item.environmentId),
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

        client.setQueryData<readonly Session.Info[]>(
          endedKey(item.environmentId),
          (list) => list && withEnded(list, item.data.session),
        )

        return
      case "session.removed":
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.sessionId) })
        client.setQueryData<readonly Session.Info[]>(endedKey(item.environmentId), (list) =>
          list?.filter((each) => each.sessionId !== item.data.sessionId),
        )

        return
      case "harness.updated":
        void client.invalidateQueries({ queryKey: ["models", item.environmentId, item.data.harness.harnessId] })

        return
      case "permission.asked":
      case "permission.replied":
        void client.invalidateQueries({ queryKey: permissionsKey(item.environmentId, item.data.sessionId) })

        return
      case "form.created":
      case "form.replied":
      case "form.cancelled":
        void client.invalidateQueries({ queryKey: formsKey(item.environmentId, item.data.sessionId) })

        return
      case "session.model.selected":
        void client.invalidateQueries({ queryKey: sessionKey(item.environmentId, item.data.sessionId) })

        return
      case "session.usage.updated":
        client.setQueryData(usedKey(item.environmentId, item.data.sessionId), item.data.usage)

        return
      case "command.updated":
        void client.invalidateQueries({ queryKey: commandsKey(item.environmentId, item.data.sessionId) })

        return
      default:
    }
  }
