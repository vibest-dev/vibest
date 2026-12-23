import { useMutation, useQuery } from "@tanstack/react-query"
import type { Chat } from "@vibest/schema/chat"
import type { HarnessModel } from "@vibest/schema/session"

import type { ModelsRequest, SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import { chatKey } from "./queries.ts"

export interface Setting {
  readonly label: string
  readonly value: string
  readonly options: ReadonlyArray<{
    readonly label: string
    readonly current: boolean
    readonly control: Chat.Control
  }>
}

export const settingsOf = (
  { model, effort, efforts, changes }: Chat.Info,
  models: readonly HarnessModel[],
): readonly Setting[] => {
  const runs = ({ modelId, provider }: HarnessModel) =>
    modelId === model?.model && (provider === undefined || provider === model.provider)

  const settings: Setting[] = []

  if (model !== null)
    settings.push({
      label: "Model",
      value: models.find(runs)?.name ?? model.model,
      options: models.map((each) => ({
        label: [each.provider, each.name].filter(Boolean).join(" / "),
        current: runs(each),
        control: { type: "model", provider: each.provider ?? null, model: each.modelId },
      })),
    })

  if (efforts.length > 0)
    settings.push({
      label: "Effort",
      value: effort ?? "Effort",
      options: (changes === null ? [] : efforts).map((each) => ({
        label: each,
        current: each === effort,
        control: { type: "effort", effort: each },
      })),
    })

  return settings
}

export const commandOf = (text: string, commands: Chat.Info["commands"]): Chat.Control | undefined => {
  const [, name, args = ""] = /^\/(\S+)\s*([^]*)$/.exec(text) ?? []
  const command = commands.find((each) => each.name === name)

  return command && { type: "command", name: command.name, args }
}

const usedOf = (context: Chat.Info["context"]) =>
  context === null || context.tokens === null || context.window === 0
    ? null
    : `${Math.round((context.tokens / context.window) * 100)}% of context used`

export const useChat = ({ sessionId, environmentId, harness, provider }: SessionRequest & ModelsRequest) => {
  const { api } = useApp()

  const { data: chat } = useQuery({
    queryKey: chatKey(environmentId, sessionId),
    queryFn: () => api.chat({ sessionId, environmentId }),
  })

  const { data: models } = useQuery({
    queryKey: ["models", environmentId, harness, provider],
    queryFn: () => api.models({ harness, provider, environmentId }),
    enabled: chat !== undefined && chat.changes !== null,
  })

  const change = useMutation({
    mutationFn: (control: Chat.Control) => api.control({ sessionId, environmentId, control }),
  })

  return {
    settings: chat === undefined ? [] : settingsOf(chat, models ?? []),
    note: chat?.changes === "default" ? `Also becomes your default for new ${harness} sessions` : null,
    used: usedOf(chat?.context ?? null),
    commands: chat?.commands ?? [],
    change,
  }
}
