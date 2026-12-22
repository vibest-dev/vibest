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
import { expect, needs, paneOf, replyOf, row, rows, until } from "../world.ts"
import { countFacts, inboxRows, piEntry, runSub } from "./delivery.ts"
import { dropHerdrSession } from "./inbox.ts"
import { withSession } from "./integration.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "S74",
    covers: ["S85"],
    title:
      "vibest send --steer to a Pi subagent in a held execution reaches the model in that same execution, nothing is interrupted, and a send queued earlier is delivered after it ends, in the next execution; on an idle session --steer is a plain send",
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
        await until(
          "the steer handed to Pi",
          () => inboxRows(w, "recipient_session_id = ? AND delivery = 'steer' AND status != 'pending'", sub) > 0,
          30_000,
        )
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

        const outcomes = () =>
          rows<{ id: number; status: string | null }>(
            w,
            "SELECT id, outcome AS status FROM execution WHERE session_id = ? ORDER BY id",
            sub,
          )

        const first = outcomes()[0]?.id
        const steered = delivered.find((d) => d.content.includes("done-steered"))
        const earlier = delivered.find((d) => d.content.includes("done-earlier"))
        expect(
          steered?.execution === first && earlier !== undefined && earlier.execution > first!,
          `the steer did not join the held execution ${first} before the earlier send: ${JSON.stringify(delivered)}`,
        )
        expect(model.asked("steered") > 0, "the model was never asked the steered message")
        expect(
          JSON.stringify(outcomes().map((e) => e.status)) === '["completed","completed"]',
          `the subagent's executions: ${JSON.stringify(outcomes())}`,
        )

        await w.ok(["send", "--steer", sub, "--", ask("idle")], { cwd: m.repo, timeoutMs: 60_000 })
        await until("the idle steer's reply", async () => (await replyOf(w, sub, m.repo)).includes("done-idle"), 60_000)
        expect(
          JSON.stringify(outcomes().map((e) => e.status)) === '["completed","completed","completed"]',
          `after the idle steer the subagent's executions: ${JSON.stringify(outcomes())}`,
        )
        expect(
          countFacts(
            w,
            "type = 'session.inbox.enqueued.4' AND json_extract(data, '$.sessionId') = ? AND json_extract(data, '$.delivery') = 'steer'",
            sub,
          ) === 2,
          "the steers were not stored as steers",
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
      "two vibest send --steer in quick succession to a Pi subagent in a long execution are both delivered, the subagent ends on a completed execution, and neither is reported as not started",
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
        await until(
          "both steers handed to Pi",
          () => inboxRows(w, "recipient_session_id = ? AND delivery = 'steer' AND status = 'pending'", sub) === 0,
          30_000,
        )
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
          outcomes.at(-1)?.outcome === "completed" && (await replyOf(w, sub, m.repo)).includes("done-"),
          `the subagent did not end on a completed execution: ${JSON.stringify(outcomes)}`,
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
    id: "S85-claude",
    covers: ["S74"],
    title:
      "two vibest send --steer to a Claude session running a tool call reach the model between tool calls in the same execution, nothing is interrupted, and a plain send made at the same time is delivered after it ends, in the next execution",
    run: async (w) => {
      needs("claude", "herdr")
      const asked = new Set<string>()

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"

        const words = [
          ...r.messages
            .map(text)
            .join("\n")
            .matchAll(/steer-(?:first|second)|plain-later|stuck/g),
        ].map((m) => m[0])

        for (const word of words) asked.add(word)

        if (words.includes("plain-later")) return "done-plain-later\nstatus: completed"

        if (words.includes("steer-second")) return "done-steered\nstatus: completed"

        if (words.includes("stuck")) return { tool: "Bash", input: { command: "sleep 2", description: "wait" } }

        return "status: completed"
      })

      try {
        const flags = await claudeEnv(w, "steer-mid-turn", model.url)
        await withSession(w, "claude", envArgs(flags), "Say stuck.", async ({ id }) => {
          await until("the execution running its tool", () => asked.has("stuck"), 120_000)

          const execution = row<{ id: number }>(
            w,
            "SELECT id FROM execution WHERE session_id = ? AND outcome IS NULL",
            id,
          )?.id

          await w.ok(["send", "--steer", id, "--", "Say steer-first."], { timeoutMs: 60_000 })
          await w.ok(["send", id, "--", "Say plain-later."], { timeoutMs: 60_000 })
          await w.ok(["send", "--steer", id, "--", "Say steer-second."], { timeoutMs: 60_000 })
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
            180_000,
          )

          const delivered = rows<{ delivery: string; execution: number | null; content: string }>(
            w,
            "SELECT delivery, recipient_execution_id AS execution, text AS content FROM inbox WHERE recipient_session_id = ? AND sender_type = 'user' AND text LIKE 'Say %' ORDER BY id",
            id,
          )

          const outcomes = rows<{ id: number; outcome: string | null }>(
            w,
            "SELECT id, outcome FROM execution WHERE session_id = ? ORDER BY id",
            id,
          )

          const steers = delivered.filter((d) => d.delivery === "steer")
          const plain = delivered.find((d) => d.delivery === "queue")
          expect(
            execution !== undefined && steers.length === 2 && steers.every((s) => s.execution === execution),
            `the steers did not join the running execution ${execution}: ${JSON.stringify(delivered)}`,
          )
          expect(
            plain?.execution !== null && plain !== undefined && plain.execution! > execution!,
            `the plain send was not delivered after the execution: ${JSON.stringify(delivered)}`,
          )
          expect(
            outcomes.every((e) => e.outcome === "completed"),
            `an execution was interrupted or did not complete: ${JSON.stringify(outcomes)}`,
          )
          expect(asked.has("plain-later"), "the model was never asked the plain send")
        })
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S86-claude",
    covers: ["S4", "I7"],
    title:
      "a send after an Esc reaches Claude: Claude refuses the plugin's submit, vibestd types only the wake line with its id, and the turn it starts takes the send by that id as context; while the box holds a draft nothing is typed, the draft goes alone when the person sends it, and the send is delivered after it",
    run: async (w) => {
      needs("claude", "herdr")
      const WAKE = "vibest: you have new messages"
      let held = 0
      const wakeTurns: Array<string> = []
      const draftTurns: Array<string> = []

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"
        const last = text(lastUser(r))

        if (last.includes(WAKE)) wakeTurns.push(last)
        else if (last.includes("HALF-A-DRAFT")) draftTurns.push(last)
        else if (last.includes("HOLD-ME")) {
          held++

          return new Promise<Step>(() => {})
        }

        return "status: completed"
      })

      try {
        const flags = await claudeEnv(w, "wake-line", model.url)
        await withSession(w, "claude", envArgs(flags), "Answer once.", async ({ id, socket }) => {
          const outcome = () =>
            row<{ outcome: string | null }>(
              w,
              "SELECT outcome FROM execution WHERE session_id = ? ORDER BY id DESC LIMIT 1",
              id,
            )?.outcome

          const status = (marker: string) =>
            row<{ status: string }>(
              w,
              "SELECT status FROM inbox WHERE recipient_session_id = ? AND text LIKE ?",
              id,
              `%${marker}%`,
            )?.status

          const pane = async (action: "send-keys" | "send-text", input: string) => {
            const sent = await w.run(w.root, ["herdr", "pane", action, paneOf(w, id)!, input], {
              env: { HERDR_SOCKET_PATH: socket },
            })

            expect(sent.code === 0, `herdr ${action} ${input}: ${sent.stderr}`)
          }

          const holdThenEsc = async (nth: number) => {
            await w.ok(["send", id, `HOLD-ME ${nth}`])
            await until(`held execution ${nth} at the model`, () => held === nth, 60_000)
            await pane("send-keys", "esc")
            await until(`execution ${nth} interrupted`, () => outcome() === "interrupted", 60_000)
          }

          await until("the task's result", () => outcome() === "completed", 120_000)
          await holdThenEsc(1)
          await w.ok(["send", id, "AFTER-INTERRUPT"])
          await until("the send delivered", () => status("AFTER-INTERRUPT") === "delivered", 90_000)

          const screen = (await w.vibest(["read", id, "--lines", "60"])).stdout
          expect(
            wakeTurns.some((t) => t.includes("AFTER-INTERRUPT")),
            `no wake-line turn carried the send: ${JSON.stringify(wakeTurns)}`,
          )
          expect(screen.includes(WAKE), `the pane does not show the wake line: ${screen}`)

          await until("the wake turn's result", () => outcome() === "completed", 60_000)
          await holdThenEsc(2)
          await pane("send-text", "HALF-A-DRAFT")
          await until(
            "the draft in the box",
            async () => (await w.vibest(["read", id, "--lines", "60"])).stdout.includes("HALF-A-DRAFT"),
            30_000,
          )
          await w.ok(["send", id, "BEHIND-IT"])
          await Bun.sleep(5_000)
          expect(status("BEHIND-IT") === "pending", `the send behind a draft is ${status("BEHIND-IT")}`)
          expect(draftTurns.length === 0, `the draft was sent: ${JSON.stringify(draftTurns)}`)
          await pane("send-keys", "enter")
          await until("the send delivered after the draft", () => status("BEHIND-IT") === "delivered", 90_000)
          expect(
            draftTurns.length > 0 && draftTurns.every((t) => !t.includes("BEHIND-IT")),
            `the draft did not go alone: ${JSON.stringify(draftTurns)}`,
          )
        })
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
