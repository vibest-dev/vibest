import type { Check } from "../check.ts"
import { creatorIn, entryRun, type Message, piDir, reply, sseHeaders, text, toolCall } from "../fake-model.ts"
import { binary, expect, needs, rows, runId, until } from "../world.ts"
import { dropHerdrSession, project as newRepository } from "./inbox.ts"

type Ref = { environmentId: string; sessionId: string }

type Issue = { issueId: string; number: number; status: string; sessions: Array<Ref>; artifacts: Array<string> }

type Listed = Ref & { state: string }

type IssueResult = { issue: Issue; sessions: Array<Listed> }

type Item = {
  attentionId: string
  sessionId: string | null
  issueId: string | null
  summary: string
  ui: { type: string; source: string } | null
  resolvedAt: number | null
}

const ANSWER = "choose-a-please"

const UI =
  'root = Column([Text("Login form: a or b?"), Button(Text("a"), action=Event("reply", userMessage="choose-a"))])'

const BROKEN_UI = 'root = Carousel([Text("a")])'

const firstExecution = [
  `${binary} issue update 1 --status in_progress`,
  `${binary} issue update 1 --status blocked`,
  `${binary} attention open 'pick a or b' --issue 1`,
  `printf '%s' '${UI}' | ${binary} attention open 'pick a or b for the login form' --issue 1 --ui -`,
  `printf '%s' '${BROKEN_UI}' | ${binary} attention open 'a broken ui' --ui -`,
  `${binary} attention resolve att_ -- self-answer`,
]

const answeredExecution = [
  `${binary} issue update 1 --status done`,
  `${binary} attention open 'one more question'`,
  `${binary} attention open 'about the docs' --issue 2`,
]

const UNANSWERED = "without an answer"

const workerModel = () => {
  const outputs: Array<string> = []
  const prompts: Array<string> = []
  let calls = 0

  const answer = (messages: ReadonlyArray<Message>) => {
    const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

    if (creatorIn(system) === undefined) return entryRun(messages) ?? reply("ok")
    const lastUser = messages.findLastIndex((m) => m.role === "user")
    const prompt = text(messages[lastUser])
    const done = messages.slice(lastUser + 1).filter((m) => m.role === "tool")
    const last = messages.at(-1)

    if (last?.role === "tool") outputs.push(text(last))
    else prompts.push(prompt)

    if (prompt.includes(UNANSWERED)) return reply("noted")
    const steps = prompt.includes(ANSWER) ? answeredExecution : firstExecution
    const next = steps[done.length]

    return next === undefined ? reply("waiting") : toolCall(`call${++calls}`, "bash", { command: next })
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }

      return new Response(answer(messages), { headers: sseHeaders })
    },
  })

  return { outputs, prompts, url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "P10",
    covers: ["P11"],
    title:
      "issues and the attention queue: vibest run --issue 1 puts a Pi subagent (fake model) on I-1, and with the root session added, vibest issue get 1 and vibest ls --issue 1 list both with their state; the subagent moves I-1 to blocked and asks twice (two items), the second time with a ui that is listed and read as A2UI messages, while a broken ui returns the compiler's error and records nothing; it cannot answer itself; the user's resolve with a message reaches it and resolves the item, whose ui is then null, and it marks I-1 done; a closed issue and the user's dismissal resolve its next items and tell it so, and an archive resolves the rest",
    run: async (w) => {
      needs("pi", "herdr")
      const model = workerModel()
      const session = `${w.herdrSession}-issues`

      try {
        const repo = await newRepository(w, "issues")
        const cwd = { cwd: repo }
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-issues", model.url)}`
        await w.freshServer()
        await w.ok(["project", "add"], cwd)

        const t1 = await w.json<Issue>(["issue", "create", "Ship login"], cwd)
        const t2 = await w.json<Issue>(["issue", "create", "Write docs", "--status", "backlog"], cwd)
        expect(t1.number === 1 && t1.status === "todo", `I-1: ${JSON.stringify(t1)}`)
        expect(t2.number === 2 && t2.status === "backlog", `I-2: ${JSON.stringify(t2)}`)
        const planned = await w.json<Issue>(["issue", "update", "I-1", "--add-artifact", "artifacts/plan.md"], cwd)
        expect(planned.artifacts.includes("artifacts/plan.md"), `I-1 artifacts: ${planned.artifacts}`)
        const absolute = await w.vibest(["issue", "update", "1", "--add-artifact", "/etc/hosts"], cwd)
        expect(absolute.code !== 0, `an absolute artifact path was accepted: ${absolute.stdout}`)

        await w.startEntry({
          harness: "pi",
          session,
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: env.slice("PI_CODING_AGENT_DIR=".length) },
          timeoutMs: 60_000,
        })

        const worker = await runId(
          w,
          {
            harness: "pi",
            flags: ["--issue", "1", "--env", env, "--runtime-session", session],
            prompt: "Work on I-1.",
          },
          {
            cwd: repo,
            timeoutMs: 60_000,
          },
        )

        const environmentId = w.environmentId
        const [listedIssue] = (await w.json<{ data: Array<Issue> }>(["issue", "ls"], cwd)).data
        expect(
          listedIssue?.sessions.length === 1 &&
            listedIssue.sessions[0]!.environmentId === environmentId &&
            listedIssue.sessions[0]!.sessionId === worker,
          `I-1 after vibest run --issue 1: ${JSON.stringify(listedIssue)}`,
        )
        const entry = (await w.entryOf(repo))!

        const linked = await w.json<Issue>(
          ["issue", "update", "1", "--add-session", JSON.stringify({ environmentId, sessionId: entry })],
          cwd,
        )

        expect(
          linked.sessions.every((s) => s.environmentId === environmentId) &&
            linked.sessions.map((s) => s.sessionId).join() === [worker, entry].join(),
          `I-1 sessions: ${JSON.stringify(linked.sessions)}`,
        )

        const open = () => w.json<{ data: Array<Item> }>(["attention", "ls"], cwd).then((l) => l.data)
        const issue = (n: string) => w.json<IssueResult>(["issue", "get", n], cwd)
        const onIssue = (await issue("1")).sessions
        const lsIssue = (await w.json<{ data: Array<Listed> }>(["ls", "--issue", "I-1"], cwd)).data

        expect(
          onIssue
            .map((s) => s.sessionId)
            .sort()
            .join() === [worker, entry].sort().join() &&
            onIssue.every((s) => s.state !== "" && s.environmentId === environmentId) &&
            lsIssue.every((s) => s.environmentId === environmentId) &&
            lsIssue
              .map((s) => s.sessionId)
              .sort()
              .join() ===
              onIssue
                .map((s) => s.sessionId)
                .sort()
                .join(),
          `issue get 1: ${JSON.stringify(onIssue)}; ls --issue I-1: ${JSON.stringify(lsIssue)}`,
        )

        await until("the worker asked twice and tried to answer itself", () => model.outputs.length >= 6, 180_000)
        expect((await issue("1")).issue.status === "blocked", `I-1 is ${(await issue("1")).issue.status}`)
        const [asked, first, ...more] = await open()
        expect(
          asked !== undefined &&
            more.length === 0 &&
            first?.sessionId === worker &&
            first.summary === "pick a or b" &&
            first.ui === null &&
            asked.sessionId === worker &&
            asked.issueId === t1.issueId &&
            asked.summary === "pick a or b for the login form" &&
            asked.ui?.type === "a2ui" &&
            asked.ui.source === UI,
          `the queue after two asks (two items) and a broken one: ${JSON.stringify(await open())}`,
        )
        expect(
          model.outputs.some((output) => output.includes("InvalidAttention") && output.includes("Carousel")),
          `the broken ui's answer: ${model.outputs.join("\n---\n")}`,
        )
        expect(asked!.resolvedAt === null, "the worker's own answer resolved its item")

        const drawn = await w.json<{ type: string; messages: Array<unknown> }>(
          ["api", "experimental.attention.ui", "--attention-id", asked!.attentionId],
          cwd,
        )

        expect(
          drawn.type === "a2ui" && JSON.stringify(drawn.messages).includes('"userMessage":"choose-a"'),
          `experimental.attention.ui: ${JSON.stringify(drawn)}`,
        )

        const [replied] = (
          await w.json<{ data: Array<Item> }>(["attention", "resolve", asked!.attentionId, "--", ANSWER], cwd)
        ).data

        expect(
          replied?.resolvedAt !== null && replied?.ui === null,
          `resolve with a message: ${JSON.stringify(replied)}`,
        )
        const afterReply = await open()
        expect(
          !afterReply.some((i) => i.attentionId === asked!.attentionId || i.attentionId === first!.attentionId),
          `open after the reply: ${JSON.stringify(afterReply)}`,
        )
        const all = (await w.json<{ data: Array<Item> }>(["attention", "ls", "--all"], cwd)).data
        expect(
          all.some((i) => i.attentionId === asked!.attentionId && i.resolvedAt !== null),
          `--all: ${JSON.stringify(all)}`,
        )

        await until(
          "the worker got the answer and closed I-1",
          async () => (await issue("1")).issue.status === "done",
          180_000,
        )
        expect(
          model.prompts.some((p) => p.includes(ANSWER)),
          `the worker's prompts: ${model.prompts}`,
        )
        await until("the worker asked two more questions", async () => (await open()).length === 2, 60_000)

        const docs = await w.json<Item>(["attention", "open", "review the docs", "--issue", "2"], cwd)
        await w.ok(["issue", "update", "2", "--status", "canceled"], cwd)
        const items = (await w.json<{ data: Array<Item> }>(["attention", "ls", "--all"], cwd)).data
        const closed = items.find((item) => item.attentionId === docs.attentionId)
        expect(
          closed !== undefined && closed.resolvedAt !== null,
          `a canceled issue left its item open: ${JSON.stringify(closed)}`,
        )

        const [last, ...rest] = await open()
        expect(
          rest.length === 0 && last?.sessionId === worker && last.summary === "one more question",
          `open after the docs issue closed: ${JSON.stringify(await open())}`,
        )
        await w.ok(["attention", "resolve", last!.attentionId], cwd)

        const told = () =>
          rows<{ text: string }>(
            w,
            "SELECT text FROM inbox WHERE recipient_session_id = ? AND sender_type = 'vibest' AND status = 'delivered'",
            worker,
          )
            .map((each) => each.text)
            .join("\n")

        await until(
          "the worker was told its items ended unanswered",
          () =>
            told().includes('("about the docs") ended without an answer: its issue was closed') &&
            told().includes(`The user dismissed your attention item ${last!.attentionId} ("one more question")`),
          60_000,
        )
        await w.ok(["archive", worker], cwd)
        expect((await open()).length === 0, `open after the archive: ${JSON.stringify(await open())}`)
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
]

export default { source: import.meta.filename, checks }
