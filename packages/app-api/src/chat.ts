import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Command } from "@vibest/schema/command"
import type { InboxItem } from "@vibest/schema/inbox-item"
import { type Delivery, type HarnessModel, SEND_FILES_LIMIT, SEND_FILES_LIMIT_MIB } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import type { VibestHarness, VibestSession } from "@vibest/state/vibest-model"
import { Predicate } from "effect"
import { useCallback, useState } from "react"

import type { Model, ModelsRequest } from "./api.ts"
import { useApp, useLive } from "./context.ts"
import type { Conversation } from "./conversation.ts"
import { type Attachment, type Draft, EMPTY, joined, type StoredWords, useDraft } from "./draft.ts"
import { commandsKey, modelsKey, sessionKey, usedKey } from "./queries.ts"
import { count } from "./rows.ts"
import type { Rewordable } from "./turns.ts"

export type ModelChoice = SessionModel.SwitchInput["model"]

export interface Setting {
  readonly label: string
  readonly value: string | null
  readonly options: ReadonlyArray<{
    readonly label: string
    readonly current: boolean
    readonly model: ModelChoice
  }>
}

const runs =
  (model: Model | null) =>
  ({ modelId, provider }: HarnessModel): boolean =>
    modelId === model?.id && (provider === undefined || provider === model.providerId)

export const modelSetting = (model: Model | null, models: readonly HarnessModel[]): Setting => {
  const showProvider = new Set(models.flatMap(({ provider }) => (provider ? [provider] : []))).size > 1

  return {
    label: "Model",
    value: models.find(runs(model))?.name ?? model?.id ?? null,
    options: models.map((each) => ({
      label: showProvider ? [each.provider, each.name].filter(Boolean).join(" / ") : each.name,
      current: runs(model)(each),
      model: { providerId: each.provider ?? null, id: each.modelId },
    })),
  }
}

export const settingsOf = (
  model: ModelChoice | null,
  models: readonly HarnessModel[],
  switches: VibestHarness["switchModel"] | null,
): readonly Setting[] => {
  if (model === null) return []
  const { providerId, id, variant = null } = model
  const { variants = [] } = models.find(runs(model)) ?? {}
  const efforts = switches === null ? [] : variants

  const effort = {
    label: "Effort",
    value: variant,
    options: efforts.map((each) => ({
      label: each.id,
      current: each.id === variant,
      model: { providerId, id, variant: each.id },
    })),
  }

  return [
    modelSetting(model, switches === null ? [] : models),
    ...(variant === null && efforts.length === 0 ? [] : [effort]),
  ]
}

export const refusalOf = (text: string, commands: readonly Command.Info[]): string | null => {
  const [, name = ""] = /^\/(\S+)/.exec(text) ?? []

  return commands.some((each) => each.terminal && each.name === name)
    ? `/${name} works only in the agent's terminal.`
    : null
}

export interface Fill {
  readonly percent: number
  readonly tokens: number
  readonly window: number
  readonly lastTurn: string | null
}

const short = (count: number) => {
  if (count < 1000) return String(count)
  const [size, unit] = count < 1_000_000 ? [1000, "k"] : [1_000_000, "M"]
  const digits = count < 10 * size || unit === "M" ? 10 : 1

  return `${Math.floor((count / size) * digits) / digits}${unit}`
}

const lastTurnOf = ({ turn }: SessionModel.ContextUsage) => {
  if (turn === undefined) return null
  const words = `Last turn: ${short(turn.written)} written, ${short(turn.cached)} from cache`

  if (turn.cost === undefined) return words

  return `${words}, ${turn.cost < 0.01 ? "<$0.01" : `$${turn.cost.toFixed(2)}`}`
}

export const fillOf = (usage: SessionModel.ContextUsage | null): Fill | null => {
  if (usage === null || usage.window.limit === 0) return null
  const percent = Math.min(100, Math.round((usage.window.measured / usage.window.limit) * 100))

  return { percent, tokens: usage.window.measured, window: usage.window.limit, lastTurn: lastTurnOf(usage) }
}

const sizeOf = (files: readonly Attachment[]) => files.reduce((sum, { content }) => sum + content.byteLength, 0)

export const tooLarge = (files: readonly Attachment[]): string | null =>
  sizeOf(files) > SEND_FILES_LIMIT ? `The files are too large: a message takes ${SEND_FILES_LIMIT_MIB} MB.` : null

const LIST_AGAIN_MS = 30_000

export const useModels = ({ harness, provider, environmentId }: ModelsRequest, enabled: boolean) => {
  const { api } = useApp()

  const {
    data: models = [],
    isLoading,
    isLoadingError,
  } = useQuery({
    queryKey: modelsKey(environmentId, harness, provider),
    queryFn: () => api.models({ harness, provider, environmentId }),
    enabled,
    refetchInterval: ({ state }) => state.status === "error" && LIST_AGAIN_MS,
  })

  return { models, missing: isLoadingError ? ("failed" as const) : isLoading ? ("loading" as const) : null }
}

const inUse = ({ provider, model, variant = null }: VibestSession["session"]): ModelChoice | null =>
  model === null ? null : { providerId: provider, id: model, variant }

const draftOf = ({ payload: { text, files } }: InboxItem.Cancelled): Draft => ({
  text,
  files: files.map(({ name, mediaType, content }) => ({ name, mediaType, content, url: null })),
})

const newRequest = () => `app-${Date.now()}-${Math.random().toString(36).slice(2)}`

const byPerson = ({ sender, failed }: InboxItem.Info): boolean => sender.type === "user" && failed === undefined

export const useChat = (session: VibestSession["session"], conversation: Conversation, stored: StoredWords) => {
  const { api } = useApp()
  const client = useQueryClient()
  const { sessionId, environmentId, harness } = session
  const place = { sessionId, environmentId }
  const [draft, setDraft, readDraft] = useDraft(sessionId, stored)
  const [problem, setProblem] = useState<string | null>(null)

  const switches = useLive(
    ({ harnesses }) =>
      harnesses.find((list) => list.environmentId === environmentId)?.harnesses.find(({ id }) => id === harness)
        ?.switchModel ?? null,
  )

  const { data: usage = null } = useQuery({
    queryKey: usedKey(environmentId, sessionId),
    queryFn: () => api.contextUsage(place),
  })

  const { data: commands = [] } = useQuery({
    queryKey: commandsKey(environmentId, sessionId),
    queryFn: () => api.commands(place),
  })

  const resends = useLive(
    ({ harnesses }) =>
      harnesses.find((list) => list.environmentId === environmentId)?.harnesses.find(({ id }) => id === harness)
        ?.editMessages === true,
  )

  const [rewording, setRewording] = useState<Rewordable | null>(null)

  const resend = useMutation({
    mutationFn: (said: Rewordable) => api.resend({ ...place, ...said }),
    onMutate: () => setProblem(null),
    onSuccess: () => {
      setRewording(null)
      conversation.reload()
    },
    onError: (error) =>
      setProblem(
        Predicate.isTagged(error, "MessageNotEdited")
          ? `Couldn't change the message: ${error.message}.`
          : "Couldn't send. Your text is still here.",
      ),
  })

  const reword = useCallback((said: Rewordable) => {
    setProblem(null)
    setRewording(said)
  }, [])

  const { models, missing } = useModels({ harness, provider: null, environmentId }, switches !== null)

  const putBack = (given: Draft) => setDraft((now) => joined(given, now))

  const send = useMutation({
    mutationFn: ({ text, files, requestId }: Draft & { readonly requestId: string }) =>
      api.sendToSession({
        ...place,
        text,
        files: files.map(({ name, content }) => ({ name, content })),
        delivery: "queue" satisfies Delivery,
        requestId,
      }),
    onMutate: ({ text, files, requestId }) =>
      conversation.sending({
        text,
        files: files.map(({ name, mediaType, url }) => ({ place: null, name, mediaType, url })),
        rests: !conversation.busy,
        requestId,
      }),
    onSuccess: (_, __, id) => conversation.sent(id),
    onError: (_error, said, id) => {
      if (id !== undefined && !conversation.unsent(id)) return conversation.sent(id)
      putBack(said)
      setProblem("Couldn't send. Your text is still here.")
    },
  })

  const { mutate } = send

  const give = useCallback(
    (said: Draft) => {
      setProblem(null)
      mutate({ ...said, requestId: said.requestId ?? newRequest() })
    },
    [mutate],
  )

  const say = useCallback(
    (text: string) => {
      const unsent = readDraft()
      const again = unsent.requestId !== undefined && unsent.text === text && unsent.files.length === 0

      if (!again) return give({ text, files: [] })
      setDraft(() => EMPTY)
      give(unsent)
    },
    [give, readDraft, setDraft],
  )

  const take = useMutation({
    mutationFn: (inboxId: number) => api.takeBack({ ...place, inboxId }),
    onSuccess: (taken) =>
      taken === null ? setProblem("The agent has this message already.") : putBack(draftOf(taken)),
    onError: () => setProblem("Couldn't take the message back. Try again."),
    onSettled: conversation.readNewer,
  })

  const steer = useMutation({
    mutationFn: (inboxId: number) => api.steer({ ...place, inboxId }),
    onError: () => setProblem("Couldn't send the message now. Try again."),
    onSettled: conversation.readNewer,
  })

  const takeAll = async () => {
    const waiting = (await api.inbox(place)).filter(byPerson)
    const taken = await Promise.allSettled(waiting.map(({ id }) => api.takeBack({ ...place, inboxId: id })))
    const missed = taken.filter(({ status }) => status === "rejected").length

    putBack(
      taken
        .flatMap((each) => (each.status === "fulfilled" && each.value !== null ? [draftOf(each.value)] : []))
        .reduce(joined, EMPTY),
    )

    if (missed > 0) setProblem(`Couldn't take back ${count(missed, "waiting message")}.`)
  }

  const stop = useMutation({
    mutationFn: async () => {
      await takeAll().catch(() => setProblem("Couldn't take back what waits."))
      await api.interrupt(place)
    },
    onError: () => setProblem("Couldn't stop the agent. Try again."),
    onSettled: conversation.readNewer,
  })

  const change = useMutation({
    mutationFn: (model: ModelChoice) => api.switchModel({ ...place, model }),
    onMutate: () => setProblem(null),
    onSuccess: () => client.invalidateQueries({ queryKey: sessionKey(environmentId, sessionId) }),
    onError: (error) =>
      setProblem(
        Predicate.isTagged(error, "ModelNotSwitched")
          ? `Couldn't change this: ${error.message}`
          : "Couldn't change this. Try again.",
      ),
  })

  return {
    settings: settingsOf(change.isPending ? change.variables : inUse(session), models, switches),
    missing,
    becomesDefault: switches === "default",
    fill: fillOf(usage),
    commands: commands.filter(({ terminal }) => !terminal),
    problem,
    draft: rewording === null ? draft : { ...EMPTY, text: rewording.text },
    changing: change.isPending,
    canReword: resends && !conversation.busy && conversation.waiting.length === 0,
    rewording: rewording !== null,
    resending: resend.isPending,
    reword,
    dropReword: () => {
      setProblem(null)
      setRewording(null)
    },
    write: (text: string) => {
      setProblem(null)

      if (rewording !== null) return setRewording({ ...rewording, text })
      setDraft((now) => (now.text === text ? now : { text, files: now.files }))
    },
    attach: (files: readonly Attachment[]) => {
      const all = [...draft.files, ...files]
      const large = tooLarge(all)

      setProblem(large)

      if (large === null) setDraft(({ text }) => ({ text, files: all }))
    },
    detach: (at: number) => setDraft(({ text, files }) => ({ text, files: files.filter((_, i) => i !== at) })),
    tell: setProblem,
    say,
    change: (model: ModelChoice) => change.mutate(model),
    edit: (inboxId: number) => take.mutate(inboxId),
    sendNow: (inboxId: number) => steer.mutate(inboxId),
    stop: () => stop.mutate(),
    submit: () => {
      const said = { ...draft, text: (rewording?.text ?? draft.text).trim() }
      const refused = refusalOf(said.text, commands)

      if (refused !== null) return setProblem(refused)

      if (rewording !== null) return resend.mutate({ messageId: rewording.messageId, text: said.text })
      setDraft(() => EMPTY)
      give(said)
    },
  }
}

export type AgentChat = ReturnType<typeof useChat>
