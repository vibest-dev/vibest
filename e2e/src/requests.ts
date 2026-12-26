import path from "node:path"

import type { Form } from "@vibest/schema/form"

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
      await w.json<{ data: ReadonlyArray<Form.Info> }>(
        ["api", "experimental.session.form.list", "--session-id", sessionId],
        at,
      )
    ).data

  const needs = async () =>
    (await w.json<{ session: { needs: string | null } }>(["api", "session.get", "--session-id", sessionId], at)).session
      .needs

  const note = async (step: string) => void seen.push({ step, needs: await needs(), screen: await screen() })

  return {
    needs,
    note,
    open,
    shown: async (question: string) => {
      await until(
        `"${question}" listed`,
        async () => JSON.stringify((await open()).at(0) ?? "").includes(question),
        60_000,
      )
      await until(`"${question}" on screen`, async () => (await screen()).includes(question), 20_000)
      await note(JSON.stringify(await open()))
      expect((await needs()) === "answer", `the session does not need an answer: ${await needs()}`)
    },
    answer: async (...choices: ReadonlyArray<ReadonlyArray<string>>) => {
      const [form] = await open()
      const reply = ["api", "experimental.session.form.reply", "--session-id", sessionId]

      const answer = Object.fromEntries(
        form!.fields.map(({ key, type }, i) => [key, type === "multiselect" ? choices[i]! : choices[i]![0]!]),
      )

      const data = JSON.stringify({ answer })
      await w.ok([...reply, "--form-id", form!.id, "--data", data], at)
      await note(`answered through the api: ${data}`)
    },
    none: async (question: string) => {
      await until("no form left", async () => (await open()).length === 0, 30_000)
      await until(`"${question}" no longer asked`, async () => (await needs()) !== "answer", 30_000)
      await note("no form left")
    },
    write: (evidence: string, id: string) =>
      w.writeEvidence(path.join(evidence, `${id}-questions.json`), JSON.stringify(seen, null, 2)),
  }
}
