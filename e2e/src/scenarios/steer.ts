import type { Check } from "../check.ts"
import {
  ask,
  claudeEnv,
  envArgs,
  fakeAnthropic,
  heldModel,
  lastUser,
  type Step,
  subagentFolder,
  text,
} from "../fake-model.ts"
import { expect, needs, replyOf, row, rows, until } from "../world.ts"
import { countFacts, inboxRows, piEntry, runSub } from "./delivery.ts"
import { dropHerdrSession } from "./inbox.ts"
import { withSession } from "./integration.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "S74",
    title:
      "vibest send --steer ends a Pi subagent's held execution interrupted and its message is delivered alone before a send queued earlier; on an idle session --steer is a plain send",
    run: async (w) => {
      needs("pi", "herdr")
      const entryModel = heldModel()
      entryModel.release()
      const model = heldModel()
      let session = ""

      try {
        const m = await piEntry(w, "steer", entryModel.url)
        session = m.session
        const sub = await runSub(w, m.repo, session, model.url, "pi-steer-sub", ask("stuck"))
        await until("the subagent's execution held", () => model.held() > 0, 60_000)
        await w.ok(["send", sub, "--", ask("earlier")], { cwd: m.repo })
        await w.ok(["send", "--steer", sub, "--", ask("steered")], { cwd: m.repo, timeoutMs: 60_000 })
        model.release()
        await until(
          "the earlier send's reply",
          async () => (await replyOf(w, sub, m.repo)).includes("done-earlier"),
          90_000,
        )

        const delivered = rows<{ execution: number; content: string }>(
          w,
          "SELECT recipient_execution_id AS execution, text AS content FROM inbox WHERE recipient_session_id = ? AND status = 'delivered' AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) ORDER BY recipient_execution_id",
          sub,
        )

        expect(
          delivered.length === 2 &&
            delivered[0]!.content.includes("done-steered") &&
            delivered[1]!.content.includes("done-earlier") &&
            delivered[0]!.execution < delivered[1]!.execution,
          `the steered message was not delivered alone before the earlier one: ${JSON.stringify(delivered)}`,
        )
        expect(model.asked("steered") > 0, "the model was never asked the steered message")

        const outcomes = () =>
          rows<{ status: string | null }>(
            w,
            "SELECT outcome AS status FROM execution WHERE session_id = ? ORDER BY id",
            sub,
          ).map((t) => t.status)

        expect(
          JSON.stringify(outcomes()) === '["interrupted","succeeded","succeeded"]',
          `the subagent's executions: ${JSON.stringify(outcomes())}`,
        )

        await w.ok(["send", "--steer", sub, "--", ask("idle")], { cwd: m.repo, timeoutMs: 60_000 })
        await until("the idle steer's reply", async () => (await replyOf(w, sub, m.repo)).includes("done-idle"), 60_000)
        expect(
          JSON.stringify(outcomes()) === '["interrupted","succeeded","succeeded","succeeded"]',
          `after the idle steer the subagent's executions: ${JSON.stringify(outcomes())}`,
        )
        expect(
          countFacts(
            w,
            "type = 'session.inbox.enqueued.4' AND json_extract(data, '$.sessionId') = ? AND json_extract(data, '$.delivery') = 'steer'",
            sub,
          ) === 1,
          "the steer on the idle session was not a plain send",
        )
      } finally {
        entryModel.stop()
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "S74-twice",
    title:
      "two vibest send --steer in quick succession to a Pi subagent in a long execution are both delivered, the subagent ends on a succeeded execution, and neither is reported as not started",
    run: async (w) => {
      needs("pi", "herdr")
      const entryModel = heldModel()
      entryModel.release()
      const model = heldModel()
      let session = ""

      try {
        const m = await piEntry(w, "steer-twice", entryModel.url)
        session = m.session
        const sub = await runSub(w, m.repo, session, model.url, "pi-steer-twice-sub", ask("stuck"))
        await until("the subagent's execution held", () => model.held() > 0, 60_000)
        const first = w.ok(["send", "--steer", sub, "--", ask("first")], { cwd: m.repo, timeoutMs: 60_000 })
        await until(
          "the first steer queued",
          () => inboxRows(w, "recipient_session_id = ? AND delivery = 'steer'", sub) > 0,
          30_000,
        )
        const second = w.ok(["send", "--steer", sub, "--", ask("second")], { cwd: m.repo, timeoutMs: 60_000 })
        await Promise.all([first, second])
        await until("a steer asked of the model", () => model.asked("first") + model.asked("second") > 0, 60_000)
        model.release()
        await until(
          "the subagent idle with nothing left to deliver",
          () =>
            inboxRows(w, "recipient_session_id = ? AND status NOT IN ('delivered', 'failed')", sub) === 0 &&
            row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NULL", sub)
              ?.n === 0,
          90_000,
        )

        const steers = rows<{ status: string; execution: number | null; content: string }>(
          w,
          "SELECT status, recipient_execution_id AS execution, text AS content FROM inbox WHERE recipient_session_id = ? AND delivery = 'steer' ORDER BY id",
          sub,
        )

        const outcomes = rows<{ id: number; outcome: string | null; failure: string | null }>(
          w,
          "SELECT id, outcome, failure FROM execution WHERE session_id = ? ORDER BY id",
          sub,
        )

        expect(
          steers.length === 2 && steers.every((s) => s.status === "delivered" && s.execution !== null),
          `both steers were not delivered: ${JSON.stringify(steers)}; executions ${JSON.stringify(outcomes)}`,
        )
        expect(
          outcomes.every((e) => e.outcome !== "not_started" && e.outcome !== "lost" && e.outcome !== "failed"),
          `an execution of the subagent did not start or was lost: ${JSON.stringify(outcomes)}`,
        )
        expect(
          outcomes.at(-1)?.outcome === "succeeded" && (await replyOf(w, sub, m.repo)).includes("done-"),
          `the subagent did not end on a succeeded execution: ${JSON.stringify(outcomes)}`,
        )
        expect(
          inboxRows(w, "text LIKE '%did not start%' OR text LIKE '%was not delivered%'") === 0,
          "a notice said a steer did not start or was not delivered",
        )
      } finally {
        entryModel.stop()
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "S74-twice-claude",
    title:
      "two vibest send --steer in quick succession to a Claude session running a long tool call are both delivered, the session ends on a succeeded execution, and neither steer is reported as not started",
    run: async (w) => {
      needs("claude", "herdr")
      const held: Array<() => void> = []
      const asked = new Set<string>()
      let released = false

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"

        const word = [
          ...r.messages
            .map(text)
            .join("\n")
            .matchAll(/steer-(?:first|second)|stuck/g),
        ].at(-1)?.[0]

        if (word === undefined) return "status: completed"
        asked.add(word)

        if (word === "stuck" && r.results.length === 0)
          return { tool: "Bash", input: { command: "sleep 60", description: "wait" } }
        const answer = `done-${word}\nstatus: completed`

        if (released) return answer

        return new Promise<Step>((resolve) => held.push(() => resolve(answer)))
      })

      try {
        const flags = await claudeEnv(w, "steer-twice", model.url)
        await withSession(w, "claude", envArgs(flags), "Say stuck.", async ({ id }) => {
          await until("the execution running its tool", () => asked.has("stuck"), 120_000)
          const first = w.ok(["send", "--steer", id, "--", "Say steer-first."], { timeoutMs: 60_000 })
          await until(
            "the first steer queued",
            () =>
              (row<{ n: number }>(
                w,
                "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND delivery = 'steer'",
                id,
              )?.n ?? 0) > 0,
            30_000,
          )
          const second = w.ok(["send", "--steer", id, "--", "Say steer-second."], { timeoutMs: 60_000 })
          await Promise.all([first, second])
          await until(
            "a steer asked of the model",
            () => asked.has("steer-first") || asked.has("steer-second"),
            30_000,
          ).catch(async (e: Error) => {
            const screen = await w.vibest(["read", id, "--lines", "40"])
            throw new Error(
              `${e.message}; requests ${JSON.stringify(model.requests.slice(-4).map((r) => [r.tools.length, text(lastUser(r)).slice(-400)]))}; screen ${screen.stdout}`,
            )
          })
          released = true

          for (const go of held.splice(0)) go()
          await until(
            "the session idle with nothing left to deliver",
            () =>
              (row<{ n: number }>(
                w,
                "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND status NOT IN ('delivered', 'failed')",
                id,
              )?.n ?? 0) === 0 &&
              row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NULL", id)
                ?.n === 0,
            120_000,
          )

          const steers = rows<{ status: string; execution: number | null }>(
            w,
            "SELECT status, recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ? AND delivery = 'steer' ORDER BY id",
            id,
          )

          const outcomes = rows<{ id: number; outcome: string | null; failure: string | null }>(
            w,
            "SELECT id, outcome, failure FROM execution WHERE session_id = ? ORDER BY id",
            id,
          )

          expect(
            steers.length === 2 && steers.every((s) => s.status === "delivered" && s.execution !== null),
            `both steers were not delivered: ${JSON.stringify(steers)}; executions ${JSON.stringify(outcomes)}`,
          )
          expect(
            outcomes.every((e) => e.outcome !== "not_started" && e.outcome !== "lost" && e.outcome !== "failed"),
            `an execution did not start or was lost: ${JSON.stringify(outcomes)}`,
          )
          expect(
            outcomes.at(-1)?.outcome === "succeeded",
            `the session did not end on a succeeded execution: ${JSON.stringify(outcomes)}`,
          )
          expect(
            asked.has("steer-first") && asked.has("steer-second"),
            `the model was not asked both steers: ${JSON.stringify([...asked])}`,
          )
        })
      } finally {
        for (const go of held.splice(0)) go()
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
