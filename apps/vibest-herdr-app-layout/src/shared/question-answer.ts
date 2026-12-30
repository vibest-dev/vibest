import type { OpenRequest, Request } from "@vibest/state/asked"

import { VibestdError } from "./refusal.ts"
import type { answerSession, SessionAnswer } from "./vibest-source.ts"

type Form = Extract<Request, { fields: unknown }>

type Field = Form["fields"][number]

export const INSTEAD = "What should it do instead?"

const planOf = (request: Request) => {
  if (!("fields" in request) || request.metadata.kind !== "plan") return null
  const choice = request.fields.find((field) => !field.when?.length)

  const feedback = request.fields.find((field) =>
    field.when?.some((test) => test.key === choice?.key && test.op === "eq"),
  )

  return { choice, feedback }
}

export const fieldsOfRequest = (request: Request): readonly Field[] => {
  if (!("fields" in request)) return [{ key: "message", type: "string", placeholder: INSTEAD }]
  const plan = planOf(request)

  if (!plan) return request.fields

  return plan.feedback ? [{ key: plan.feedback.key, type: "string", placeholder: "Or say what to change" }] : []
}

export const takesWords = (field: Field): boolean => !field.options || field.custom === true

export interface FieldPrompt {
  readonly title: string | null
  readonly description: string | null
  readonly mutedTitle: boolean
}

export const fieldPrompt = (field: Field, isFirst: boolean, summary: string, isPlan: boolean): FieldPrompt => {
  const repeatedDescription = !isPlan && isFirst && field.description === summary
  const description = field.description && !repeatedDescription ? field.description : null
  const title = field.title && field.title !== summary ? field.title : null

  return { title, description, mutedTitle: Boolean(field.description) }
}

export const offers = (request: Request) => {
  if ("fields" in request) return [] as const

  return [
    { decision: "once", label: "Yes" },
    { decision: "reject", label: "No" },
    ...(request.always ? [{ decision: "always" as const, label: request.always }] : []),
  ] as const
}

export class QuestionAnswer {
  readonly choices = new Map<string, readonly string[]>()
  readonly words = new Map<string, string>()
  status: "open" | "sending" | "sent" | "closed" = "open"
  error = ""

  constructor(
    readonly ref: OpenRequest,
    readonly request: Request,
  ) {
    for (const field of fieldsOfRequest(request)) {
      if (field.default === undefined) continue

      if (field.type === "string" && !field.options) this.words.set(field.key, field.default)
      else this.choices.set(field.key, [field.default].flat())
    }
  }

  get planButtons() {
    const plan = planOf(this.request)

    if (!plan) return null
    const { choice, feedback } = plan
    const words = feedback && this.words.get(feedback.key)?.trim()

    return (choice?.options ?? []).map(({ value, label }) => {
      const answer = { [choice.key]: value }

      if (words && feedback.when.some((test) => test.key === choice.key && test.op === "eq" && test.value === value))
        answer[feedback.key] = words

      return { value, label, answer }
    })
  }

  get filled(): boolean {
    return (
      this.status !== "sent" &&
      (this.status === "sending" ||
        fieldsOfRequest(this.request).some((field) => {
          const words = this.words.get(field.key) ?? ""

          if (!field.options) return words !== (field.default ?? "")
          const initial = field.default === undefined ? [] : [field.default].flat()

          return words !== "" || JSON.stringify(this.choices.get(field.key) ?? []) !== JSON.stringify(initial)
        }))
    )
  }

  choose(field: Field, value: string): void {
    const on = this.choices.get(field.key) ?? []

    const next =
      field.type === "string" ? [value] : on.includes(value) ? on.filter((each) => each !== value) : [...on, value]

    this.choices.set(field.key, next)

    if (field.type === "string") this.words.delete(field.key)
  }

  write(field: Field, words: string): void {
    this.words.set(field.key, words)

    if (field.type === "string" && words.trim()) this.choices.delete(field.key)
  }

  get form() {
    const answer: Record<string, string | readonly string[]> = Object.create(null)
    const fields: Field[] = []
    let missing = false

    for (const field of fieldsOfRequest(this.request)) {
      const { key, when = [] } = field

      if (!when.every((test) => (answer[test.key] === test.value) === (test.op === "eq"))) continue

      if (!field.hidden) fields.push(field)
      const words = this.words.get(key)?.trim()
      const selected = this.choices.get(key) ?? []
      const values = words ? [...selected, words] : selected

      if (values.length) answer[key] = field.type === "multiselect" ? values : values[0]
      else if (field.required) missing = true
    }

    return { answer, fields, missing }
  }

  decision(decision: "once" | "reject" | "always"): SessionAnswer {
    const message = this.words.get("message")?.trim()

    return decision === "reject" && message ? { decision, message } : { decision }
  }

  async send(payload: SessionAnswer, reply: typeof answerSession): Promise<void> {
    if (this.status !== "open") return
    this.status = "sending"
    this.error = ""

    try {
      await reply(this.ref, payload)
      this.status = "sent"
    } catch (cause) {
      const tag = cause instanceof VibestdError ? cause.tag : ""

      if (tag === "PermissionNotFound" || tag === "FormNotFound" || tag === "SessionNotFound") {
        this.status = "closed"

        return
      }

      this.status = "open"
      this.error =
        tag === "InvalidFormAnswer"
          ? "Check your answer. This question may need words."
          : "Couldn't confirm your answer. Check the session."
    }
  }
}
