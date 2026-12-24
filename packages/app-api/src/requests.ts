import { useQuery } from "@tanstack/react-query"
import type { Request } from "@vibest/schema/request"
import { useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import { requestsKey } from "./queries.ts"

export const useRequests = (session: SessionRequest) => {
  const { api } = useApp()

  const { data } = useQuery({
    queryKey: requestsKey(session.environmentId, session.sessionId),
    queryFn: () => api.requests(session),
  })

  return data ?? []
}

interface Given {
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
    complete: choices.every((chosen) => chosen.length > 0),
    pick: (n: number, label: string) => {
      const { labels } = answers[n]!

      if (labels.includes(label)) change(n, { labels: labels.filter((each) => each !== label) })
      else if (questions[n]!.multiple) change(n, { labels: [...labels, label] })
      else change(n, { labels: [label], own: "" })
    },
    write: (n: number, own: string) => change(n, questions[n]!.multiple ? { own } : { own, labels: [] }),
  }
}
