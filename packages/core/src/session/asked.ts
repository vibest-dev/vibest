import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"
import type { Request } from "@vibest/schema/request"
import { Predicate } from "effect"

type Asking<T extends Request.Asked["type"]> = Extract<Request.Asked, { readonly type: T }>

const EFFECTS = { once: "allow", always: "allow_always", reject: "deny" } as const

const CHOICE = "choice"

const MESSAGE = "message"

const optionOf = (options: ReadonlyArray<Request.Option>, effect: Request.Option["effect"]) =>
  options.find((option) => option.effect === effect)

const bySubagent = ({ subagent }: Request.Info) => (subagent === undefined ? {} : { subagent })

export const permissionOf = (request: Request.Info): Permission.Info | undefined => {
  const { requestId, asked } = request

  if (asked.type !== "permission") return undefined
  const { kind, toolName, title, detail, facts, options } = asked

  return {
    id: requestId,
    action: kind === "other" ? toolName : kind,
    title,
    detail,
    facts,
    always: optionOf(options, "allow_always")?.label ?? null,
    ...bySubagent(request),
  }
}

export const decided = (
  options: ReadonlyArray<Request.Option>,
  { decision, message }: Permission.Reply,
): Request.Answer | undefined => {
  const option = optionOf(options, EFFECTS[decision])

  return option && { type: "option", optionId: option.optionId, ...(message !== undefined && { text: message }) }
}

const questionField = ({ question, header, options, multiple, ownWords }: Request.Question, n: number): Form.Field => {
  const field = {
    key: `q${n}`,
    ...(header !== undefined && { title: header }),
    description: question,
    custom: ownWords !== false,
  }

  const choices = options.map(({ label, description }) => ({
    value: label,
    label,
    ...(description !== undefined && { description }),
  }))

  return multiple
    ? { ...field, type: "multiselect", options: choices }
    : { ...field, type: "string", ...(choices.length > 0 && { options: choices }) }
}

const planFields = ({ options }: Asking<"plan">): ReadonlyArray<Form.Field> => {
  const no = optionOf(options, "deny")

  const choice: Form.Field = {
    key: CHOICE,
    type: "string",
    required: true,
    options: options.map(({ optionId, label }) => ({ value: optionId, label })),
  }

  return no === undefined
    ? [choice]
    : [choice, { key: MESSAGE, type: "string", when: [{ key: CHOICE, op: "eq", value: no.optionId }] }]
}

export const formOf = (request: Request.Info): Form.Info | undefined => {
  const { requestId: id, asked } = request

  switch (asked.type) {
    case "permission":
      return undefined
    case "question":
      return {
        id,
        title: "Questions",
        metadata: { kind: "question", ...bySubagent(request) },
        facts: [],
        fields: asked.questions.map(questionField),
      }
    case "plan":
      return {
        id,
        title: "Plan",
        description: asked.plan,
        metadata: { kind: "plan", ...bySubagent(request) },
        facts: asked.facts,
        fields: planFields(asked),
      }
  }
}

const isWords = Predicate.isString

const areWords = (value: unknown): value is ReadonlyArray<string> => Array.isArray(value) && value.every(isWords)

export const filled = (
  asked: Asking<"question" | "plan">,
  answer: Form.Answer,
): Request.Answer | { readonly wrong: string } => {
  if (asked.type === "plan") {
    const { [CHOICE]: optionId, [MESSAGE]: text } = answer

    if (!isWords(optionId) || !asked.options.some((option) => option.optionId === optionId))
      return { wrong: `${CHOICE} is not one of its options` }

    return { type: "option", optionId, ...(isWords(text) && text !== "" && { text }) }
  }

  const choices: Array<ReadonlyArray<string>> = []

  for (const [n, { multiple, options, ownWords }] of asked.questions.entries()) {
    const value = answer[`q${n}`]
    const chosen = value === undefined ? [] : multiple ? value : [value]

    if (!areWords(chosen)) return { wrong: `q${n} takes ${multiple ? "a list of texts" : "one text"}` }

    if (ownWords === false && !chosen.every((choice) => options.some(({ label }) => label === choice)))
      return { wrong: `q${n} takes only its options` }
    choices.push(chosen)
  }

  return { type: "choices", choices }
}
