import { type Request, waiting } from "@vibest/state/asked"
import { MINI, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { emptyState } from "@vibest/state/watch-state"
import { expect, it, vi } from "vitest"

import { askKey } from "./attention-selection.ts"
import { readRequests } from "./hub-data.ts"
import { InlineAttentionState } from "./inline-attention-state.ts"
import { KeptDrafts } from "./kept-drafts.ts"
import { fieldPrompt, fieldsOfRequest, offers, QuestionAnswer } from "./question-answer.ts"
import { VibestdError } from "./refusal.ts"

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

it("answers a plan that asks for words as a plain question", async () => {
  const field = { key: "q0", title: "Plan", type: "string", required: true, custom: true } as const
  const draft = new QuestionAnswer(ref, { ...question, fields: [field] })
  expect(draft.planButtons).toBeNull()
  expect(draft.form.missing).toBe(true)
  draft.write(field, "Revise the first step")
  const reply = vi.fn(async () => {})
  await draft.send({ answer: draft.form.answer }, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { answer: { q0: "Revise the first step" } })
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

it("requires a named plan decision and sends feedback only with the choice that asks for it", async () => {
  const choice = {
    key: "choice",
    type: "string",
    default: "allow",
    options: [
      { value: "allow_auto", label: "Yes, and go on in Auto" },
      { value: "allow_edits", label: "Yes, and accept edits" },
      { value: "allow", label: "Yes, and ask before each edit" },
      { value: "deny", label: "No" },
    ],
  } as const

  const message = { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "deny" }] } as const
  const draft = new QuestionAnswer(ref, { ...question, metadata: { kind: "plan" }, fields: [choice, message] })
  expect(draft.filled).toBe(false)
  expect(draft.form.answer).toEqual({})
  expect(draft.choices.size).toBe(0)
  expect(draft.planButtons.map(({ label }) => label)).toEqual(choice.options.map(({ label }) => label))
  expect(draft.planButtons[3].answer).toEqual({ choice: "deny" })
  draft.write(draft.form.fields[0], "Skip step 2")
  expect(draft.planButtons.map(({ answer }) => answer)).toEqual([
    { choice: "allow_auto" },
    { choice: "allow_edits" },
    { choice: "allow" },
    { choice: "deny", message: "Skip step 2" },
  ])
  const reply = vi.fn(async () => {})
  await draft.send({ answer: draft.planButtons[3].answer }, reply)
  expect(reply).toHaveBeenCalledExactlyOnceWith(ref, { answer: { choice: "deny", message: "Skip step 2" } })
})

it("keeps the draft open through a failed read and a retry, until a successful read confirms closure", async () => {
  const agent = sessionOf({ ...ref, status: "blocked" })
  const state = { ...emptyState(""), sessions: [agent] }
  const selection = new InlineAttentionState()
  const draft = new QuestionAnswer(ref, question)
  const drafts = new KeptDrafts((key) => key === askKey(ref) && draft.filled)

  const sync = (refs: readonly (typeof ref)[]) => {
    const open = waiting(state, [], refs)
    const unlisted = new Set(drafts.unlisted(open))
    const items = [...unlisted, ...open]
    const visible = selection.syncVisible("page", items, (item) => unlisted.has(item))

    return { ...visible, closed: items.some((item) => askKey(item) === visible.openKey && unlisted.has(item)) }
  }

  selection.toggle("page", askKey(ref))
  sync([ref])
  draft.write(question.fields[0], "Still working")

  const failed = await readRequests(
    agent.session,
    async () => {
      throw new Error("cannot read")
    },
    [ref],
  )

  expect(failed.status).toBe("failed")
  expect(sync(failed.refs)).toMatchObject({ openKey: askKey(ref), closed: false })
  const retry = await readRequests(agent.session, async () => [question], failed.refs)
  expect(retry.status).toBe("ready")
  expect(sync(retry.refs)).toMatchObject({ openKey: askKey(ref), closed: false })
  expect(draft.words.get("where")).toBe("Still working")
  const closed = await readRequests(agent.session, async (): Promise<[]> => [], retry.refs)
  expect(sync(closed.refs)).toMatchObject({ openKey: askKey(ref), closed: true })
})

it("keeps a closed draft apart from the next question in the same session", async () => {
  const agent = sessionOf({ ...ref, status: "blocked" })
  const state = { ...emptyState(""), sessions: [agent] }
  const selection = new InlineAttentionState()
  const draft = new QuestionAnswer(ref, question)
  const drafts = new KeptDrafts((key) => key === askKey(ref) && draft.filled)

  selection.toggle("page", askKey(ref))
  drafts.unlisted(waiting(state, [], [ref]))
  draft.write(question.fields[0], "Not sent")

  const next = waiting(state, [], [{ ...ref, requestId: "r2" }])
  const kept = new Set(drafts.unlisted(next))

  expect(selection.syncVisible("page", [...kept, ...next], (item) => kept.has(item))).toEqual({
    openKey: askKey(ref),
    forgotten: null,
  })
  expect(draft.words.get("where")).toBe("Not sent")

  const forgotten = selection.leave()

  expect(forgotten).toBe(askKey(ref))
  drafts.forget(forgotten!)
  expect(selection.syncVisible("page", [...drafts.unlisted(next), ...next], () => false)).toEqual({
    openKey: null,
    forgotten: null,
  })

  const reply = vi.fn(async () => {
    throw new VibestdError("FormNotFound", "Gone")
  })

  await draft.send({ answer: draft.form.answer }, reply)
  await draft.send({ answer: draft.form.answer }, reply)
  expect(reply).toHaveBeenCalledTimes(1)
  expect(draft.status).toBe("closed")
  expect(draft.filled).toBe(true)
})

it("omits a form field's heading or description when it already stands in the card heading", () => {
  const first = {
    key: "q0",
    type: "string",
    title: "Placement",
    description: "Where should the delivery day show?",
  } as const

  const second = { key: "q1", type: "string", title: "Fallback", description: "Keep the fallback?" } as const

  expect(fieldPrompt(first, true, first.description, false)).toEqual({
    title: "Placement",
    description: null,
    mutedTitle: true,
  })
  expect(fieldPrompt(second, false, first.description, false)).toEqual({
    title: "Fallback",
    description: "Keep the fallback?",
    mutedTitle: true,
  })
  expect(fieldPrompt({ key: "q0", type: "string", title: "Confirm" }, true, "Confirm", false)).toEqual({
    title: null,
    description: null,
    mutedTitle: false,
  })
  expect(fieldPrompt(first, true, first.description, true)).toEqual({
    title: "Placement",
    description: first.description,
    mutedTitle: true,
  })
})
