import path from "node:path"

import type { Request } from "@vibest/schema/request"

import { expect, until, type World } from "./world.ts"

export const askedOf = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
  screen: () => Promise<string>,
) => {
  const seen: Array<{ readonly step: string; readonly needs: string | null; readonly screen: string }> = []

  const open = async () =>
    (
      await w.json<{ data: ReadonlyArray<Request.Info> }>(
        ["api", "experimental.session.requestList", "--session-id", sessionId],
        at,
      )
    ).data

  const needs = async () =>
    (await w.json<{ session: { needs: string | null } }>(["api", "session.get", "--session-id", sessionId], at)).session
      .needs

  const note = async (step: string) => void seen.push({ step, needs: await needs(), screen: await screen() })

  const questionsOf = (request: Request.Info | undefined) =>
    request?.asked.type === "question" ? request.asked.questions : []

  return {
    needs,
    note,
    open,
    shown: async (question: string) => {
      await until(
        `"${question}" listed`,
        async () => questionsOf((await open()).at(0)).some((each) => each.question === question),
        60_000,
      )
      await until(`"${question}" on screen`, async () => (await screen()).includes(question), 20_000)
      await note(JSON.stringify(await open()))
      expect((await needs()) === "answer", `the session does not need an answer: ${await needs()}`)
    },
    answer: async (...choices: ReadonlyArray<ReadonlyArray<string>>) => {
      const [request] = await open()
      const reply = ["api", "experimental.session.requestReply", "--session-id", sessionId]
      const data = JSON.stringify({ type: "choices", choices })
      await w.ok([...reply, "--request-id", request!.requestId, "--data", data], at)
      await note(`answered through the api: ${data}`)
    },
    none: async (question: string) => {
      await until("no request left", async () => (await open()).length === 0, 30_000)
      await until(`"${question}" no longer asked`, async () => (await needs()) !== "answer", 30_000)
      await note("no request left")
    },
    write: (evidence: string, id: string) =>
      w.writeEvidence(path.join(evidence, `${id}-questions.json`), JSON.stringify(seen, null, 2)),
  }
}
