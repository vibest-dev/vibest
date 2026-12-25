import { useMutation, useQuery } from "@tanstack/react-query"
import type { Chat } from "@vibest/schema/chat"
import { type Delivery, type HarnessModel, SEND_FILES_LIMIT, SEND_FILES_LIMIT_MIB } from "@vibest/schema/session"
import { useEffect, useState } from "react"

import type { ModelsRequest, SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import type { Conversation } from "./conversation.ts"
import { chatKey } from "./queries.ts"
import type { Attached } from "./turns.ts"

export interface Attachment extends Omit<Attached, "ref"> {
  readonly content: Uint8Array
}

export interface Draft {
  readonly text: string
  readonly files: readonly Attachment[]
}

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

export interface Fill {
  readonly percent: number
  readonly tokens: number
  readonly window: number
}

export const fillOf = (context: Chat.Info["context"]): Fill | null =>
  context === null || context.tokens === null || context.window === 0
    ? null
    : {
        percent: Math.min(100, Math.round((context.tokens / context.window) * 100)),
        tokens: context.tokens,
        window: context.window,
      }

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

const EMPTY: Draft = { text: "", files: [] }

const drafts = new Map<string, Draft>()

const PICTURES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["heic", "image/heic"],
])

export const mediaTypeOf = (name: string): string =>
  PICTURES.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ?? "application/octet-stream"

export const joined = (first: Draft, then: Draft): Draft => ({
  text: [first.text, then.text].filter(Boolean).join("\n\n"),
  files: [...first.files, ...then.files],
})

const sizeOf = (files: readonly Attachment[]) => files.reduce((sum, { content }) => sum + content.byteLength, 0)

export const tooLarge = (files: readonly Attachment[]): string | null =>
  sizeOf(files) > SEND_FILES_LIMIT ? `The files are too large: a message takes ${SEND_FILES_LIMIT_MIB} MB.` : null

export const useChat = ({
  sessionId,
  environmentId,
  harness,
  provider,
  conversation,
}: SessionRequest & ModelsRequest & { readonly conversation: Conversation }) => {
  const { api } = useApp()
  const [draft, setDraft] = useState(() => drafts.get(sessionId) ?? EMPTY)
  const [problem, setProblem] = useState<string | null>(null)
  const [typed, setTyped] = useState<ReadonlyArray<{ readonly controlId: string; readonly text: string }>>([])
  const [read, setRead] = useState<readonly string[]>([])

  useEffect(() => {
    drafts.set(sessionId, draft)
  }, [draft, sessionId])

  const { data: chat = NOTHING } = useQuery({
    queryKey: chatKey(environmentId, sessionId),
    queryFn: () => api.chat({ sessionId, environmentId }),
  })

  const { data: models = [] } = useQuery({
    queryKey: ["models", environmentId, harness, provider],
    queryFn: () => api.models({ harness, provider, environmentId }),
    enabled: chat.changes !== null,
  })

  const putBack = (given: Draft) => setDraft((now) => joined(given, now))

  const send = useMutation({
    mutationFn: ({ text, files, delivery }: Draft & { readonly delivery: Delivery }) =>
      api.sendToSession({
        sessionId,
        environmentId,
        text,
        files: files.map(({ name, content }) => ({ name, content })),
        delivery,
      }),
    onMutate: ({ text, files }) =>
      conversation.sending(text, {
        files: files.map(({ name, mediaType, url }) => ({ ref: null, name, mediaType, url })),
        rests: !conversation.busy,
      }),
    onSuccess: (_, __, id) => conversation.sent(id),
    onError: (error, message, id) => {
      if (id !== undefined) conversation.unsent(id)
      putBack(message)
      setProblem(`Couldn't send the message: ${error.message}`)
    },
  })

  const take = useMutation({
    mutationFn: async ({ messageId }: { readonly messageId: number; readonly now: boolean }) => {
      const { text, files } = await api.takeBack({ sessionId, environmentId, messageId })

      return { text, files: files.map((file) => ({ ...file, mediaType: mediaTypeOf(file.name), url: null })) }
    },
    onSuccess: (taken, { now }) => {
      if (now) send.mutate({ ...taken, delivery: "steer" })
      else putBack(taken)
    },
    onError: (error) => setProblem(`Couldn't take the message back: ${error.message}`),
    onSettled: conversation.readNewer,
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
    putBack({ text: failed.map((each) => each.text).join("\n\n"), files: [] })
  }, [chat.controls, typed])

  const clear = () => {
    setProblem(null)
    setRead(chat.controls.flatMap(({ controlId, status }) => (status === "waiting" ? [] : [controlId])))
  }

  const said = chat.controls.flatMap((asked) => (read.includes(asked.controlId) ? [] : [saidOf(asked, models)]))

  return {
    settings: settingsOf(chat, models),
    note: chat.changes === "default" ? `Also becomes your default for new ${harness} sessions` : null,
    fill: fillOf(chat.context),
    commands: chat.commands,
    said: [problem, ...said].filter((line) => line !== null),
    draft,
    changing: change.isPending,
    write: (text: string) => {
      setProblem(null)
      setDraft((now) => ({ ...now, text }))
    },
    attach: (files: readonly Attachment[]) => {
      const all = [...draft.files, ...files]
      const large = tooLarge(all)

      setProblem(large)

      if (large === null) setDraft((now) => ({ ...now, files: all }))
    },
    detach: (at: number) => setDraft((now) => ({ ...now, files: now.files.filter((_, i) => i !== at) })),
    say: setProblem,
    choose: (name: string) => setDraft((now) => ({ ...now, text: withCommand(name, now.text, chat) })),
    change: (control: Chat.Control) => {
      clear()
      change.mutate({ control, text: "" })
    },
    edit: (messageId: number) => take.mutate({ messageId, now: false }),
    sendNow: (messageId: number) => take.mutate({ messageId, now: true }),
    submit: () => {
      const message = { text: draft.text.trim(), files: draft.files }
      const entered = enteredOf(message, chat)

      if (entered.type === "refused") return setProblem(entered.reason)
      clear()
      setDraft(EMPTY)

      if (entered.type === "message") send.mutate({ ...message, delivery: "queue" })
      else change.mutate({ control: entered.control, text: message.text })
    },
  }
}

export type AgentChat = ReturnType<typeof useChat>
