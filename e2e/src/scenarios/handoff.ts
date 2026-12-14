import type { Check } from "../check.ts"
import {
  claudeEnv,
  fakeAnthropic,
  lastUser,
  piDir,
  reply,
  subagentFolder,
  text,
  type AnthropicRequest,
  type Step,
} from "../fake-model.ts"
import { alive, expect, needs, row, rows, runId, Skip, until, type World } from "../world.ts"
import { entryIdOf, lastExecution, recordingModel } from "./delivery.ts"
import { dropHerdrSession, project } from "./inbox.ts"

type Process = {
  id: number
  harness: string
  pid: number | null
  conversation: string | null
  reason: string | null
  ended: number | null
}

const processes = (w: World, id: string) =>
  rows<Process>(
    w,
    "SELECT id, harness, pid, harness_session_id AS conversation, end_reason AS reason, ended_at AS ended FROM process WHERE session_id = ? ORDER BY id",
    id,
  )

const carrier = (w: World, id: string) =>
  row<{ harness: string; process: number | null }>(
    w,
    "SELECT harness, process_id AS process FROM session WHERE id = ?",
    id,
  )

const inboxOf = (w: World, id: string) =>
  rows<{ id: number; status: string }>(w, "SELECT id, status FROM inbox WHERE recipient_session_id = ? ORDER BY id", id)

const edgesOf = (w: World, id: string) =>
  rows<{ from_environment_id: string; source: string; to_environment_id: string; target: string }>(
    w,
    `SELECT from_environment_id, from_session_id AS source, to_environment_id, to_session_id AS target FROM session_edge
      WHERE (from_environment_id = ?1 AND from_session_id = ?2) OR (to_environment_id = ?1 AND to_session_id = ?2)
      ORDER BY from_environment_id, from_session_id, to_environment_id, to_session_id`,
    w.environmentId,
    id,
  )

const openExecution = (w: World, id: string) =>
  row<{ id: number }>(w, "SELECT id FROM execution WHERE session_id = ? AND owner = 1 AND started_at IS NOT NULL", id)

const userTexts = (r: AnthropicRequest) => r.messages.filter((m) => m.role === "user").map(text)

const claudeModel = (answer: (r: AnthropicRequest) => Step | Promise<Step>) =>
  fakeAnthropic((r) => (r.tools.length === 0 || subagentFolder(r.system) === undefined ? "ok" : answer(r)))

const world = async (w: World, name: string, claudeUrl: string, piUrl: string) => {
  needs("pi", "herdr")

  if (!Bun.which("claude")) throw new Skip("claude not on PATH")
  const session = `${w.herdrSession}-${name}`
  const repo = await project(w, name)

  const env = {
    PI_CODING_AGENT_DIR: await piDir(w, `pi-${name}-sub`, piUrl),
    ...(await claudeEnv(w, name, claudeUrl)),
  }

  await w.entry({ cwd: repo, session, processEnv: env })

  const run = async (task: string) =>
    await runId(
      w,
      { harness: "claude", flags: ["--runtime-session", session], prompt: task },
      { cwd: repo, timeoutMs: 120_000 },
    )

  const handoff = (id: string, ...flags: Array<string>) =>
    w.vibest(["handoff", id, ...flags], { cwd: repo, timeoutMs: 180_000 })

  return { session, repo, run, handoff }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S72",
    title:
      "vibest handoff: a Claude subagent mid-execution handed to a Pi model Pi does not list is refused with a non-zero exit, and the same Claude process keeps and completes its execution with its id, links and inbox unchanged; handed to Pi it switches, Pi gets a handoff input from vibest's records, the existing links still deliver, and a second handoff while one runs is refused",
    run: async (w) => {
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => (release = resolve))

      const claude = claudeModel((r) =>
        userTexts(r).some((t) => t.includes("s72-hold"))
          ? gate.then((): Step => "status: completed\nsummary: s72-claude-done")
          : "status: completed\nsummary: s72-claude",
      )

      const pi = recordingModel((messages) =>
        reply(
          messages.map(text).join("\n").includes("s72-after")
            ? "s72-pi-after\nstatus: completed"
            : "s72-pi\nstatus: completed",
        ),
      )

      let session = ""

      try {
        const s = await world(w, "s72", claude.url, pi.url)
        session = s.session
        const entryId = entryIdOf(w)
        const id = await s.run("Work on s72-hold.")

        await until(
          "Claude's execution is open at the model",
          () =>
            openExecution(w, id) !== undefined &&
            claude.requests.some((r) => userTexts(r).some((t) => t.includes("s72-hold"))),
          120_000,
        )
        await until("Claude's pid", () => processes(w, id).at(-1)?.pid != null, 30_000)

        const before = {
          carrier: carrier(w, id),
          process: processes(w, id).at(-1)!,
          inbox: inboxOf(w, id),
          edges: edgesOf(w, id),
        }

        const execution = openExecution(w, id)!.id

        const refused = await s.handoff(id, "--harness", "pi", "--model", "s72-no-such-model")
        expect(
          refused.code !== 0 && refused.stderr.includes("s72-no-such-model"),
          `a handoff to an unlisted Pi model answered ${refused.code}: ${refused.stdout}${refused.stderr}`,
        )
        const live = processes(w, id).filter((p) => p.ended === null)

        expect(
          live.length === 1 &&
            live[0]!.id === before.process.id &&
            live[0]!.pid === before.process.pid &&
            alive(before.process.pid!),
          `after the refused handoff the live processes are ${JSON.stringify(live)}, not Claude's ${JSON.stringify(before.process)}`,
        )

        expect(
          JSON.stringify(carrier(w, id)) === JSON.stringify(before.carrier),
          `the choice moved to ${JSON.stringify(carrier(w, id))}`,
        )
        expect(
          JSON.stringify(inboxOf(w, id)) === JSON.stringify(before.inbox),
          `the inbox changed: ${JSON.stringify(inboxOf(w, id))}`,
        )
        expect(
          JSON.stringify(edgesOf(w, id)) === JSON.stringify(before.edges),
          `the links changed: ${JSON.stringify(edgesOf(w, id))}`,
        )
        expect(openExecution(w, id)?.id === execution, "the open execution was not kept")

        release()
        await until("Claude completed its execution", () => lastExecution(w, id)?.status === "completed", 120_000)

        const both = await Promise.all([s.handoff(id, "--harness", "pi"), s.handoff(id, "--harness", "pi")])
        const done = both.find((r) => r.code === 0)
        const refused2 = both.find((r) => r.code !== 0)

        expect(
          done !== undefined && refused2?.stderr.includes("a handoff is in progress") === true,
          `two handoffs at once answered ${JSON.stringify(both.map((r) => [r.code, r.stdout + r.stderr]))}`,
        )

        const [old, next] = processes(w, id)

        expect(
          carrier(w, id)?.harness === "pi" &&
            carrier(w, id)?.process === next?.id &&
            old?.reason === "handoff" &&
            next?.ended === null,
          `after the handoff: ${JSON.stringify(carrier(w, id))}, ${JSON.stringify(processes(w, id))}`,
        )

        await until(
          "Pi got the handoff input",
          () => pi.requests.some((m) => m.map(text).join("\n").includes("handed over to you")),
          120_000,
        )

        const input = pi.requests
          .find((m) => m.map(text).join("\n").includes("handed over to you"))!
          .map(text)
          .join("\n")

        expect(
          input.includes("s72-hold") && input.includes("s72-claude-done") && input.includes("git status and git diff"),
          `the handoff input lacks the task, the reply or the git request: ${input.slice(-1500)}`,
        )

        await until(
          "Pi answered the handoff input",
          () => lastExecution(w, id)?.status === "completed" && openExecution(w, id) === undefined,
          120_000,
        )
        expect(
          JSON.stringify(edgesOf(w, id)) === JSON.stringify(before.edges),
          `the links changed: ${JSON.stringify(edgesOf(w, id))}`,
        )
        await w.okViaEntry(["send", id, "--", "Then s72-after."], { cwd: s.repo })
        await until(
          "Pi answered the message sent over the existing link",
          () => pi.requests.some((m) => m.map(text).join("\n").includes("s72-after")),
          120_000,
        )
        await until(
          "the answer recorded",
          () =>
            (
              row<{ reply: string | null }>(
                w,
                "SELECT reply FROM execution WHERE session_id = ? AND outcome = 'completed' ORDER BY id DESC LIMIT 1",
                id,
              )?.reply ?? ""
            ).includes("s72-pi-after"),
          120_000,
        )
        void entryId
      } finally {
        release()
        claude.stop()
        pi.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "S73",
    title:
      "vibest handoff from Claude to Pi with one message waiting delivers it once, to Pi, after the handoff input; handing back to Claude resumes Claude's own conversation",
    run: async (w) => {
      const claude = claudeModel((r) =>
        userTexts(r).some((t) => t.includes("handed back to you"))
          ? "s73-back\nstatus: completed"
          : userTexts(r).some((t) => t.includes("s73-hold"))
            ? new Promise<Step>(() => {})
            : "status: completed",
      )

      const pi = recordingModel(() => reply("s73-pi\nstatus: completed"))
      let session = ""

      try {
        const s = await world(w, "s73", claude.url, pi.url)
        session = s.session
        const id = await s.run("Work on s73-hold.")
        await until(
          "Claude's execution is open at the model",
          () =>
            openExecution(w, id) !== undefined &&
            claude.requests.some((r) => userTexts(r).some((t) => t.includes("s73-hold"))),
          120_000,
        )
        await until("Claude reported its conversation", () => processes(w, id).at(-1)?.conversation != null, 60_000)
        const claudeProcess = processes(w, id).at(-1)!
        await w.okViaEntry(["send", id, "--", "Also s73-pending."], { cwd: s.repo })

        const done = await s.handoff(id, "--harness", "pi")
        expect(done.code === 0, `the handoff to Pi failed: ${done.stdout}${done.stderr}`)

        await until(
          "Pi got the waiting message",
          () => pi.requests.some((m) => m.map(text).join("\n").includes("s73-pending")),
          120_000,
        )
        await until(
          "Pi went idle",
          () =>
            openExecution(w, id) === undefined &&
            inboxOf(w, id).every((m) => m.status !== "pending" && m.status !== "delivering"),
          120_000,
        )

        const last = pi.requests.at(-1)!.map(text).join("\n")
        const pendings = last.split("s73-pending").length - 1
        const handoff = last.indexOf("handed over to you")

        expect(
          handoff !== -1 && pendings === 1 && last.indexOf("s73-pending") > handoff,
          `Pi's last request must include the handoff input followed by one waiting message, found ${pendings}: ${last.slice(-1500)}`,
        )

        expect(
          !claude.requests.some((r) => userTexts(r).some((t) => t.includes("s73-pending"))),
          "Claude saw the message that was waiting during the handoff",
        )

        const delivered = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM event WHERE aggregate_id = ? AND type = 'session.inbox.delivered.1' AND json_extract(data, '$.messageId') = (SELECT id FROM inbox WHERE recipient_session_id = ? AND text LIKE '%s73-pending%')",
          id,
          id,
        )?.n

        expect(delivered === 1, `the waiting message was delivered ${delivered} times`)

        const interrupted = row<{ outcome: string }>(
          w,
          "SELECT outcome FROM execution WHERE session_id = ? ORDER BY id LIMIT 1",
          id,
        )?.outcome

        expect(interrupted === "interrupted", `Claude's execution ended ${interrupted}`)

        const back = await s.handoff(id, "--harness", "claude")
        expect(back.code === 0, `the handoff back to Claude failed: ${back.stdout}${back.stderr}`)
        const resumed = processes(w, id).at(-1)!

        expect(
          resumed.harness === "claude" && resumed.conversation === claudeProcess.conversation,
          `handed back as ${JSON.stringify(resumed)}, not Claude's conversation ${claudeProcess.conversation}`,
        )

        await until(
          "Claude got the hand-back input",
          () => claude.requests.some((r) => userTexts(r).some((t) => t.includes("handed back to you"))),
          120_000,
        )
        const handedBack = claude.requests.find((r) => userTexts(r).some((t) => t.includes("handed back to you")))!

        expect(
          userTexts(handedBack).some((t) => t.includes("s73-hold")) && text(lastUser(handedBack)).includes("s73-pi"),
          `the hand-back request lacks Claude's own conversation or what Pi did: ${JSON.stringify(userTexts(handedBack)).slice(-1500)}`,
        )
      } finally {
        claude.stop()
        pi.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
]

export default checks
