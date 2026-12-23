import { useMutation, useQuery } from "@tanstack/react-query"
import type { Chat } from "@vibest/schema/chat"
import type { Delivery, HarnessModel } from "@vibest/schema/session"
import { useEffect, useState } from "react"

import type { Draft, ModelsRequest, SessionRequest } from "./api.ts"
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

type Entered =
  | { readonly type: "message" }
  | { readonly type: "control"; readonly control: Chat.Control }
  | { readonly type: "refused"; readonly reason: string }

type Commands = Pick<Chat.Info, "commands" | "terminalCommands">

export const enteredOf = ({ text, files }: Draft, { commands, terminalCommands }: Commands): Entered => {
  const [, name = "", args = ""] = /^\/(\S+)\s*([^]*)$/.exec(text) ?? []

  if (commands.some((each) => each.name === name))
    return files.length === 0
      ? { type: "control", control: { type: "command", name, args } }
      : { type: "refused", reason: `/${name} takes no files. Remove them first.` }

  return terminalCommands.includes(name)
    ? { type: "refused", reason: `/${name} works only in the agent's terminal.` }
    : { type: "message" }
}

export const withCommand = (name: string, draft: string, offered: Commands) => {
  const entered = enteredOf({ text: draft, files: [] }, offered)
  const args = entered.type === "control" && entered.control.type === "command" ? entered.control.args : draft

  return `/${name} ${args}`
}

const askedFor = (control: Chat.Control, models: readonly HarnessModel[]) => {
  switch (control.type) {
    case "model":
      return `Model ${models.find(({ modelId }) => modelId === control.model)?.name ?? control.model}`
    case "effort":
      return `Effort ${control.effort}`
    case "command":
      return `/${control.name} ${control.args}`.trim()
  }
}

export const saidOf = ({ control, status, text }: Chat.Asked, models: readonly HarnessModel[]) => {
  const asked = askedFor(control, models)

  if (status === "waiting") return `${asked}: waiting for the agent`

  if (status === "failed") return `${asked} failed${text === null ? "" : `: ${text}`}`

  return text === null ? null : `${asked}: ${text}`
}

const usedOf = (context: Chat.Info["context"]) =>
  context === null || context.tokens === null || context.window === 0
    ? null
    : `${Math.round((context.tokens / context.window) * 100)}% of context used`

const NOTHING: Chat.Info = {
  model: null,
  effort: null,
  efforts: [],
  context: null,
  commands: [],
  terminalCommands: [],
  changes: null,
  controls: [],
}

interface Sending {
  readonly sending: (text: string) => void
  readonly unsent: (text: string, error: Error) => void
}

export const useChat = ({
  sessionId,
  environmentId,
  harness,
  provider,
  sending,
  unsent,
}: SessionRequest & ModelsRequest & Sending) => {
  const { api } = useApp()
  const [text, setText] = useState("")
  const [files, setFiles] = useState<Draft["files"]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [typed, setTyped] = useState<ReadonlyArray<{ readonly controlId: string; readonly text: string }>>([])
  const [read, setRead] = useState<readonly string[]>([])

  const { data: chat = NOTHING } = useQuery({
    queryKey: chatKey(environmentId, sessionId),
    queryFn: () => api.chat({ sessionId, environmentId }),
  })

  const { data: models = [] } = useQuery({
    queryKey: ["models", environmentId, harness, provider],
    queryFn: () => api.models({ harness, provider, environmentId }),
    enabled: chat.changes !== null,
  })

  const putBack = (draft: Draft) => {
    setText((now) => [draft.text, now].filter(Boolean).join("\n\n"))
    setFiles((attached) => [...draft.files, ...attached])
  }

  const send = useMutation({
    mutationFn: (message: Draft & { readonly delivery: Delivery }) =>
      api.sendToSession({ sessionId, environmentId, ...message }),
    onMutate: (message) => {
      if (message.text !== "") sending(message.text)
    },
    onError: (error, message) => {
      putBack(message)
      unsent(message.text, error)
    },
  })

  const change = useMutation({
    mutationFn: ({ control }: { readonly control: Chat.Control; readonly text: string }) =>
      api.control({ sessionId, environmentId, control }),
    onSuccess: ({ controlId }, asked) => setTyped((before) => [...before, { controlId, text: asked.text }]),
    onError: (error, asked) => {
      putBack({ text: asked.text, files: [] })
      setProblem(`Couldn't change the agent: ${error.message}`)
    },
  })

  useEffect(() => {
    const failed = typed.filter(({ controlId }) =>
      chat.controls.some((asked) => asked.controlId === controlId && asked.status === "failed"),
    )

    if (failed.length === 0) return
    setTyped((before) => before.filter((each) => !failed.includes(each)))
    setText((now) => [...failed.map((each) => each.text), now].filter(Boolean).join("\n\n"))
  }, [chat.controls, typed])

  const clear = () => {
    setProblem(null)
    setRead(chat.controls.flatMap(({ controlId, status }) => (status === "waiting" ? [] : [controlId])))
  }

  const said = chat.controls.flatMap((asked) => (read.includes(asked.controlId) ? [] : [saidOf(asked, models)]))

  return {
    settings: settingsOf(chat, models),
    note: chat.changes === "default" ? `Also becomes your default for new ${harness} sessions` : null,
    used: usedOf(chat.context),
    commands: chat.commands,
    said: [problem, ...said].filter((line) => line !== null),
    text,
    files,
    setFiles,
    putBack,
    send,
    changing: change.isPending,
    write: (next: string) => {
      setProblem(null)
      setText(next)
    },
    choose: (name: string) => setText((draft) => withCommand(name, draft, chat)),
    change: (control: Chat.Control) => {
      clear()
      change.mutate({ control, text: "" })
    },
    submit: (delivery: Delivery) => {
      const draft = { text: text.trim(), files }
      const entered = enteredOf(draft, chat)

      if (entered.type === "refused") return setProblem(entered.reason)
      clear()
      setText("")
      setFiles([])

      if (entered.type === "message") send.mutate({ ...draft, delivery })
      else change.mutate({ control: entered.control, text: draft.text })
    },
  }
}
