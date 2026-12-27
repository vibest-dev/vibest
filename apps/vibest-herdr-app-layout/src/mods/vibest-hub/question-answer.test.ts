import { type Request, waiting } from "@vibest/state/asked"
import { MINI, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it, vi } from "vitest"

import { VibestdError } from "../../shared/refusal.ts"
import { askKey, AttentionSelection } from "./attention-selection.ts"
import { fieldsOfRequest, offers, QuestionAnswer } from "./question-answer.ts"

const ref = { environmentId: MINI, sessionId: "ses_1", requestId: "r1", createdAt: 10 }
const permission: Request = { id: "r1", title: "Check", action: "command", detail: "ls", facts: [], always: null }

const question = {
  id: "r1",
  title: "Question",
  metadata: { kind: "question" },
  facts: [],
  fields: [
    { key: "where", type: "string", required: true, custom: true, options: [{ value: "local", label: "Here" }] },
    {
      key: "which",
      type: "multiselect",
      custom: true,
      options: [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ],
    },
  ],
} as const satisfies Request

it("offers only the program's decisions and includes words only with No", async () => {
  const always = "Yes, and allow Bash(ls) in this folder"
  const request = { ...permission, always }
  expect(offers(permission).map((offer) => offer.label)).toEqual(["Yes", "No"])
  expect(offers(request).map((offer) => offer.label)).toEqual(["Yes", "No", always])
  const draft = new QuestionAnswer(ref, request)
  const [field] = fieldsOfRequest(request)
  expect(draft.decision("reject")).toEqual({ decision: "reject" })
  draft.write(field, "Use the index instead")
  expect(draft.decision("once")).toEqual({ decision: "once" })
  expect(draft.decision("always")).toEqual({ decision: "always" })
  const reply = vi.fn(async () => {})
  await Promise.all([draft.send(draft.decision("reject"), reply), draft.send(draft.decision("once"), reply)])
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { decision: "reject", message: "Use the index instead" })
  expect(draft.filled).toBe(false)
})

it.each(["once", "reject", "always"] as const)("sends just the selected permission decision: %s", async (decision) => {
  const draft = new QuestionAnswer(ref, { ...permission, always: "Yes, and allow ls here" })
  const reply = vi.fn(async () => {})
  await draft.send(draft.decision(decision), reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { decision })
})

it("cancels a question without sending the draft as an answer", async () => {
  const draft = new QuestionAnswer(ref, question)
  draft.choose(question.fields[0], "local")
  const reply = vi.fn(async () => {})
  await draft.send(null, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, null)
  expect(draft.filled).toBe(false)
})

it("answers with the selected values, combining multiple choices and the person's words", async () => {
  const draft = new QuestionAnswer(ref, question)
  const [where, which] = question.fields
  expect(draft.form.missing).toBe(true)
  draft.choose(where, "local")
  draft.choose(which, "a")
  draft.choose(which, "b")
  expect(draft.form.answer).toEqual({ where: "local", which: ["a", "b"] })
  draft.choose(which, "a")
  draft.write(which, "gamma")
  draft.write(where, "Home")
  const reply = vi.fn(async () => {})
  await draft.send({ answer: draft.form.answer }, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { answer: { where: "Home", which: ["b", "gamma"] } })
})

it("shows and sends plan feedback only for the choice that asks for it", async () => {
  const choice = {
    key: "choice",
    type: "string",
    default: "allow",
    options: [
      { value: "allow", label: "Ask first" },
      { value: "deny", label: "No" },
    ],
  } as const

  const message = { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "deny" }] } as const
  const draft = new QuestionAnswer(ref, { ...question, metadata: { kind: "plan" }, fields: [choice, message] })
  expect(draft.filled).toBe(false)
  expect(draft.form.fields).toEqual([choice])
  draft.choose(choice, "deny")
  expect(draft.form.fields).toEqual([choice, message])
  draft.write(message, "Skip step 2")
  expect(draft.form.answer).toEqual({ choice: "deny", message: "Skip step 2" })
  draft.choose(choice, "allow")
  expect(draft.form.answer).toEqual({ choice: "allow" })
  draft.choose(choice, "deny")
  const reply = vi.fn(async () => {})
  await draft.send({ answer: draft.form.answer }, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { answer: { choice: "deny", message: "Skip step 2" } })
})

it("keeps a closed draft apart from the next question in the same session", async () => {
  const agent = sessionOf({ ...ref, status: "blocked" })
  const state = { ...emptyState(""), sessions: [agent] }
  const selection = new AttentionSelection()
  const draft = new QuestionAnswer(ref, question)
  const filled = (key: string) => key === askKey(ref) && draft.filled
  const first = selection.follow(waiting(state, [], [ref]), filled)
  draft.write(question.fields[0], "Not sent")
  const next = waiting(state, [], [{ ...ref, requestId: "r2" }])
  expect(selection.follow(next, filled)).toBe(first)
  expect(selection.closed).toBe(true)
  expect(draft.words.get("where")).toBe("Not sent")
  selection.leave()
  expect(selection.follow(next, filled)).toBe(next[0])
  expect(selection.closed).toBe(false)

  const reply = vi.fn(async () => {
    throw new VibestdError("FormNotFound", "Gone")
  })

  await draft.send({ answer: draft.form.answer }, reply)
  await draft.send(null, reply)
  expect(reply).toHaveBeenCalledTimes(1)
  expect(draft.status).toBe("closed")
  expect(draft.filled).toBe(true)
})
