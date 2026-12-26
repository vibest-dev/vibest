import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"
import { useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import { formsKey, permissionsKey } from "./queries.ts"

export type Ask =
  | { readonly type: "permission"; readonly id: string; readonly permission: Permission.Info }
  | { readonly type: "form"; readonly id: string; readonly form: Form.Info }

export type Answer =
  | { readonly type: "permission"; readonly reply: Permission.Reply }
  | { readonly type: "form"; readonly reply: Form.Reply }

export interface Question {
  readonly key: string
  readonly header: string | undefined
  readonly words: string
  readonly options: NonNullable<Extract<Form.Field, { readonly type: "string" }>["options"]>
  readonly multiple: boolean
  readonly ownWords: boolean
}

const questionOf = ({ key, title, description, options = [], type, custom }: Form.Field): Question => ({
  key,
  header: description === undefined ? undefined : title,
  words: description ?? title ?? key,
  options,
  multiple: type === "multiselect",
  ownWords: custom ?? options.length === 0,
})

export const questionsOf = ({ fields }: Form.Info): readonly Question[] =>
  fields.filter(({ when = [] }) => when.length === 0).map(questionOf)

export interface Offer {
  readonly id: string
  readonly label: string
  readonly narrowest: boolean
  readonly takesWords: boolean
  readonly answer: (words?: string) => Answer
}

export const decisionsOn = ({ always }: Permission.Info): readonly Offer[] => {
  const offer = (decision: Permission.Decision, label: string): Offer => ({
    id: decision,
    label,
    narrowest: decision === "once",
    takesWords: decision === "reject",
    answer: (message) => ({ type: "permission", reply: { decision, ...(message !== undefined && { message }) } }),
  })

  return [offer("once", "Yes"), ...(always === null ? [] : [offer("always", always)]), offer("reject", "No")]
}

export const offersIn = (form: Form.Info): readonly Offer[] => {
  const [choice] = questionsOf(form)

  if (choice === undefined) return []

  const usual = form.fields.find(({ key }) => key === choice.key)?.default

  return choice.options.map(({ value, label }) => {
    const words = form.fields.find(({ when = [] }) =>
      when.some((each) => each.key === choice.key && each.op === "eq" && each.value === value),
    )

    return {
      id: value,
      label,
      narrowest: value === usual,
      takesWords: words !== undefined,
      answer: (said) => ({
        type: "form",
        reply: {
          answer: { [choice.key]: value, ...(words !== undefined && said !== undefined && { [words.key]: said }) },
        },
      }),
    }
  })
}

export const useAsks = ({ sessionId, environmentId }: SessionRequest) => {
  const { api } = useApp()
  const client = useQueryClient()
  const session = { sessionId, environmentId }
  const [answered, setAnswered] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const permissions = useQuery({
    queryKey: permissionsKey(environmentId, sessionId),
    queryFn: () => api.permissions(session),
  })

  const forms = useQuery({ queryKey: formsKey(environmentId, sessionId), queryFn: () => api.forms(session) })

  const reply = useMutation({
    mutationFn: ({ id, answer }: { readonly id: string; readonly answer: Answer }) =>
      answer.type === "permission"
        ? api.replyToPermission({ ...session, requestId: id, reply: answer.reply })
        : api.replyToForm({ ...session, formId: id, reply: answer.reply }),
    onMutate: () => setProblem(null),
    onSuccess: (_, { id }) => setAnswered((before) => [...before, id]),
    onError: () => setProblem("Couldn't send your answer. Try again."),
    onSettled: (_, __, { answer }) =>
      client.invalidateQueries({
        queryKey: (answer.type === "permission" ? permissionsKey : formsKey)(environmentId, sessionId),
      }),
  })

  const asks = [
    ...(permissions.data ?? []).map((permission): Ask => ({ type: "permission", id: permission.id, permission })),
    ...(forms.data ?? []).map((form): Ask => ({ type: "form", id: form.id, form })),
  ]
    .filter(({ id }) => !answered.includes(id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))

  const known = permissions.data !== undefined && forms.data !== undefined
  const unread = (permissions.isError || forms.isError) && asks.length === 0

  return {
    asks: unread || (!known && asks.length === 0) ? undefined : asks,
    asksUnread: unread,
    readAsks: () => {
      void permissions.refetch()
      void forms.refetch()
    },
    problem,
    replying: reply.isPending,
    reply: (id: string, answer: Answer) => reply.mutate({ id, answer }),
  }
}

export interface Given {
  readonly values: readonly string[]
  readonly own: string
}

const NONE: Given = { values: [], own: "" }

export const useChoices = (questions: readonly Question[]) => {
  const [all, setAll] = useState<Readonly<Record<string, Given>>>({})
  const givenTo = ({ key }: Question): Given => all[key] ?? NONE

  const choicesFor = (question: Question) => {
    const { values, own } = givenTo(question)

    return [...values, own.trim()].filter(Boolean)
  }

  const change = (question: Question, next: Partial<Given>) =>
    setAll({ ...all, [question.key]: { ...givenTo(question), ...next } })

  return {
    givenTo,
    choicesFor,
    pick: (question: Question, value: string) => {
      const { values } = givenTo(question)

      if (values.includes(value)) change(question, { values: values.filter((each) => each !== value) })
      else if (question.multiple) change(question, { values: [...values, value] })
      else change(question, { values: [value], own: "" })
    },
    write: (question: Question, own: string) =>
      change(question, question.multiple || own === "" ? { own } : { own, values: [] }),
    answer: (): Answer => ({
      type: "form",
      reply: {
        answer: Object.fromEntries(
          questions.map((question) => {
            const choices = choicesFor(question)

            return [question.key, question.multiple ? choices : (choices[0] ?? "")]
          }),
        ),
      },
    }),
  }
}

export const localPath = (path: string, directory: string): string =>
  path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path
