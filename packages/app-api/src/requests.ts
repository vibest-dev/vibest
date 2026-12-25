import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Request } from "@vibest/schema/request"
import { useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import { requestsKey } from "./queries.ts"

export const useRequests = ({ sessionId, environmentId }: SessionRequest) => {
  const { api } = useApp()
  const client = useQueryClient()
  const queryKey = requestsKey(environmentId, sessionId)
  const [answered, setAnswered] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const { data, isError, refetch } = useQuery({ queryKey, queryFn: () => api.requests({ sessionId, environmentId }) })

  const reply = useMutation({
    mutationFn: (given: { readonly requestId: string; readonly answer: Request.Answer }) =>
      api.replyTo({ sessionId, environmentId, ...given }),
    onMutate: () => setProblem(null),
    onSuccess: (_, { requestId }) => setAnswered((before) => [...before, requestId]),
    onError: () => setProblem("Couldn't send your answer. Try again."),
    onSettled: () => client.invalidateQueries({ queryKey }),
  })

  const open = data?.filter(({ requestId }) => !answered.includes(requestId))
  const unread = isError && !open?.length

  return {
    requests: unread ? undefined : open,
    requestsUnread: unread,
    readRequests: () => void refetch(),
    problem,
    replying: reply.isPending,
    reply: (requestId: string, answer: Request.Answer) => reply.mutate({ requestId, answer }),
  }
}

export interface Given {
  readonly labels: readonly string[]
  readonly own: string
}

export const useChoices = (questions: ReadonlyArray<Request.Question>) => {
  const [answers, setAnswers] = useState<readonly Given[]>(() => questions.map(() => ({ labels: [], own: "" })))

  const change = (n: number, next: Partial<Given>) =>
    setAnswers(answers.map((answer, i) => (i === n ? { ...answer, ...next } : answer)))

  const choices = answers.map(({ labels, own }) => [...labels, own.trim()].filter(Boolean))

  return {
    answers,
    choices,
    pick: (n: number, label: string) => {
      const { labels } = answers[n]!

      if (labels.includes(label)) change(n, { labels: labels.filter((each) => each !== label) })
      else if (questions[n]!.multiple) change(n, { labels: [...labels, label] })
      else change(n, { labels: [label], own: "" })
    },
    write: (n: number, own: string) => change(n, questions[n]!.multiple || own === "" ? { own } : { own, labels: [] }),
  }
}

type Choosable = Exclude<Request.Asked, { readonly type: "question" }>

export const refusalOf = ({ options }: Choosable): Request.Option | undefined =>
  options.find(({ effect }) => effect === "deny")

export const localPath = (path: string, directory: string): string =>
  path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path
