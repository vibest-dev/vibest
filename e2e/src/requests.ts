import path from "node:path"

import type { Form } from "@vibest/schema/form"

import { expect, until, type World } from "./world.ts"

type Field = Form.Field

export const askedOf = (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
  screen: () => Promise<string>,
) => {
  const seen: Array<{ readonly step: string; readonly needs: string | null; readonly screen: string }> = []

  const ofForm = (operation: "list" | "reply" | "cancel", ...more: ReadonlyArray<string>) => [
    "api",
    `experimental.session.form.${operation}`,
    "--session-id",
    sessionId,
    ...more,
  ]

  const open = async () => (await w.json<{ data: ReadonlyArray<Form.Info> }>(ofForm("list"), at)).data

  const needs = async () =>
    (await w.json<{ session: { needs: string | null } }>(["api", "session.get", "--session-id", sessionId], at)).session
      .needs

  const note = async (step: string) => void seen.push({ step, needs: await needs(), screen: await screen() })

  const valueOf = ({ type, options = [] }: Field, choices: ReadonlyArray<string>) => {
    const values = choices.map((choice) => options.find(({ label }) => label === choice)?.value ?? choice)

    return type === "multiselect" ? values : values.join()
  }

  return {
    needs,
    note,
    open,
    shown: async (question: string) => {
      await until(
        `"${question}" listed`,
        async () => ((await open()).at(0)?.fields ?? []).some((each) => each.description === question),
        60_000,
      )
      await until(`"${question}" on screen`, async () => (await screen()).includes(question), 20_000)
      await note(JSON.stringify(await open()))
      expect((await needs()) === "answer", `the session does not need an answer: ${await needs()}`)
    },
    answer: async (...choices: ReadonlyArray<ReadonlyArray<string>>) => {
      const [form] = await open()
      const answer = Object.fromEntries(form!.fields.map((field, n) => [field.key, valueOf(field, choices[n] ?? [])]))
      const data = JSON.stringify({ answer })
      await w.ok(ofForm("reply", "--form-id", form!.id, "--data", data), at)
      await note(`answered through the api: ${data}`)
    },
    decline: async (message: string) => {
      const [form] = await open()
      await w.ok(ofForm("cancel", "--form-id", form!.id, "--message", message), at)
      await note(`declined through the api: ${message}`)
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
