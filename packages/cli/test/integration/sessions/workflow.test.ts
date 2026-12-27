import { assert, describe } from "@effect/vitest"
import { rootOfProject, test } from "@vibest/cli/fakes/sessions-helpers"
import { WorkflowRuntime } from "@vibest/codemode/workflow"
import { Admission } from "@vibest/core/dispatch/admission"
import { joinVirtual, processEnds, settled, until, untilVirtual, writeEnd, yieldToIo } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Workflow, WorkflowEngine, WorkflowScript, WorkflowStore } from "@vibest/core/workflow"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { SessionId } from "@vibest/schema/id"
import type { Workflow as WorkflowSchema } from "@vibest/schema/workflow"
import { Context, Effect, Exit, Layer, Scope, Struct } from "effect"
import { Digest } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const REVIEWS = `// Review three pull requests
const REVIEW = { type: "object", required: ["verdict"], properties: { verdict: { enum: ["merge", "fix first"] } } }
const rows = await Promise.all([1, 2, 3].map(async (pr) => {
  try {
    const review = await agent("Review #" + pr + ".\\nChange nothing.", { title: "Review " + pr, harness: "pi", schema: REVIEW })
    return "#" + pr + " " + review.verdict
  } catch (error) {
    return "#" + pr + " " + error.message
  }
}))
return rows.join("\\n")`

const GROUPS = `const group = async (name) => {
  const plan = await agent("Plan " + name, { title: name, harness: "pi" })
  return Promise.all([1, 2, 3, 4, 5, 6].map((n) => agent(plan + n, { title: name + n, harness: "pi" })))
}
return (await Promise.all(["A", "B"].map(group))).flat().join(" ")`

const TURNS = `// Write it and repair it until the reviewer agrees
const REVIEW = { type: "object", required: ["problems"], properties: { problems: { type: "array", items: { type: "string" } } } }
const author = agent.start({ title: "Author", harness: "pi" })
const reviewer = agent.start({ title: "Reviewer", harness: "pi", worktree: author })
let work = await author.ask("Write it")
for (let round = 1; ; round++) {
  const { problems } = await reviewer.ask("Review " + work, { schema: REVIEW })
  if (problems.length === 0 || round === 3) return { work, rounds: round, open: problems }
  work = await author.ask("Repair " + problems.join(", "))
}`

const engineOf = Effect.gen(function* () {
  const scope = yield* Scope.make()

  const context = yield* Layer.buildWithScope(
    Layer.fresh(WorkflowEngine.layer).pipe(
      Layer.provide(
        Layer.succeed(WorkflowScript.Service, {
          check: (code) => Effect.succeed(WorkflowRuntime.check(code)),
          run: WorkflowRuntime.run,
        }),
      ),
    ),
    scope,
  )

  return { engine: Context.get(context, WorkflowEngine.Service), shutDown: Scope.close(scope, Exit.void) }
})

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const herdr = yield* FakeRuntime
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const store = yield* WorkflowStore.Service
  const workflow = yield* Workflow.Service
  const lead = yield* rootOfProject(yield* makeRepository)
  yield* herdr.seedAgent("test/coord")
  const engine = yield* WorkflowEngine.Service

  const working = (run: string, count: number, on: WorkflowEngine.Interface = engine) =>
    until(on.get(run), ({ steps }) => steps.filter((step) => step.status === "running").length === count).pipe(
      Effect.tap(({ steps }) =>
        Effect.forEach(steps, (step) =>
          step.status === "running"
            ? Effect.asVoid(
                until(store.openStep(step.sessionId!), (open) => open !== undefined && open.executionId !== null),
              )
            : Effect.void,
        ),
      ),
      Effect.andThen(on.get(run)),
      Effect.map(
        ({ steps }) =>
          (title: string) =>
            SessionId.make(steps.find((step) => step.title === title)!.sessionId!),
      ),
    )

  return {
    sql,
    herdr,
    sessions,
    sessionStore,
    lead,
    engine,
    working,
    submit: workflow.submit,
    exit: (id: SessionId) =>
      herdr.updateAgent(id, (agent) => ({ ...agent, alive: false })).pipe(Effect.andThen(sessions.check(id))),
    endTurn: (id: SessionId) =>
      Effect.gen(function* () {
        yield* herdr.endExecution(id)
        const executionId = yield* sessionStore.openExecution(id)
        yield* writeEnd(id, "pi", { reply: "Submitted", ...(executionId !== undefined && { executionId }) })
        yield* sessions.check(id)
        yield* settled
      }),
    ended: (run: string, on: WorkflowEngine.Interface = engine) =>
      until(on.get(run), ({ status }) => status !== "running"),
    messages: sql<{ text: string }>`SELECT text FROM inbox
      WHERE recipient_session_id = ${lead} AND sender_type = 'vibest' ORDER BY id`.pipe(
      Effect.map((rows) => rows.map((row) => unwrapped(row.text))),
    ),
    sessionCount: sql<{ count: number }>`SELECT count(*) AS count FROM session WHERE parent_session_id = ${lead}`.pipe(
      Effect.map((rows) => rows[0]!.count),
    ),
  }
})

const statuses = (run: WorkflowSchema.Run) => run.steps.map((step) => step.status)

describe.concurrent("a run of a workflow", () => {
  test(
    "WF10: the runs a session started are listed newest first, a page at a time, without outputs",
    Effect.gen(function* () {
      const { engine, lead, working, submit, ended } = yield* setup
      const other = yield* rootOfProject(yield* makeRepository)
      const code = 'return await agent("Do", { title: "Doer", harness: "pi" })'
      const { workflowRunId: first } = yield* engine.run(lead, "do.js", code)
      yield* submit((yield* working(first, 1))("Doer"), "done")
      assert.strictEqual((yield* ended(first)).output, "done")
      const { workflowRunId: theirs } = yield* engine.run(other, "one.js", "return 1")
      const { workflowRunId: second } = yield* engine.run(lead, "two.js", "return 2")
      yield* ended(theirs)
      yield* ended(second)

      const head = yield* engine.list(lead, { limit: 1 })
      assert.deepStrictEqual(
        head.data.map((run) => run.workflowRunId),
        [second],
      )
      const rest = yield* engine.list(lead, { limit: 1, after: head.next })
      assert.deepStrictEqual(
        rest.data.map((run) => run.workflowRunId),
        [first],
      )
      assert.isUndefined(rest.next)

      const { output: _, steps, ...run } = yield* engine.get(first)
      assert.deepStrictEqual(rest.data[0], { ...run, steps: steps.map((step) => Struct.omit(step, ["output"])) })
    }),
  )

  test(
    "gives the script the outputs in any order, tells it which agent failed, and ends with one message",
    Effect.gen(function* () {
      const { engine, lead, working, submit, exit, ended, messages } = yield* setup
      const started = yield* engine.run(lead, "review.js", REVIEWS)
      assert.deepInclude(started, { creatorSessionId: lead, title: "Review three pull requests", status: "running" })
      const run = started.workflowRunId
      const of = yield* working(run, 3)

      yield* submit(of("Review 3"), '{"verdict":"fix first"}')
      yield* submit(of("Review 1"), '{"verdict":"merge"}')
      const lost = of("Review 2")
      yield* exit(lost)

      const done = yield* ended(run)
      const failure = `Review 2 (${lost}) exited before it submitted its output`
      assert.strictEqual(done.status, "completed")
      assert.strictEqual(done.output, `#1 merge\n#2 ${failure}\n#3 fix first`)
      assert.deepStrictEqual(statuses(done), ["completed", "failed", "completed"])
      assert.deepInclude(done.steps[1]!, { sessionId: lost, title: "Review 2", task: "Review #2.", error: failure })
      assert.deepStrictEqual(done.steps[0]!.output, { verdict: "merge" })

      const [message, ...more] = yield* messages
      assert.isEmpty(more)
      assert.strictEqual(
        message?.replace(/ in [^.]+\. /, " in N minutes. "),
        `Workflow "Review three pull requests" (${run}) completed in N minutes. 3 steps, 1 failed.\n\n${String(done.output)}`,
      )
    }),
  )

  test(
    "lists its steps in the order in which the script gave the tasks, also when the first is slow to begin",
    Effect.gen(function* () {
      const { lead, working } = yield* setup
      const digest = yield* Digest.Digest
      let calls = 0

      const slowFirst = Digest.Digest.of({
        ...digest,
        digestHex: (algorithm, data) =>
          Effect.andThen(calls++ === 0 ? yieldToIo : Effect.void, digest.digestHex(algorithm, data)),
      })

      const { engine } = yield* engineOf.pipe(Effect.provideService(Digest.Digest, slowFirst))
      const { workflowRunId: run } = yield* engine.run(lead, "review.js", REVIEWS)
      yield* working(run, 3, engine)
      assert.deepStrictEqual(
        (yield* engine.get(run)).steps.map((step) => step.title),
        ["Review 1", "Review 2", "Review 3"],
      )
    }),
  )

  test(
    "goes on after a restart with the stored outputs: no agent starts twice, and still eight work at most",
    Effect.gen(function* () {
      const { lead, working, submit, messages, sessionCount } = yield* setup
      const { engine: first, shutDown } = yield* engineOf
      const { workflowRunId: run } = yield* first.run(lead, "groups.js", GROUPS)
      const plans = yield* working(run, 2)
      yield* submit(plans("B"), "b")
      yield* working(run, 7)
      yield* submit(plans("A"), "a")
      const of = yield* working(run, 8)

      yield* shutDown
      yield* submit(of("A1"), "A1")
      const { engine: next } = yield* engineOf
      yield* working(run, 8, next)
      yield* settled
      assert.lengthOf((yield* next.get(run)).steps, 11)

      const done = yield* until(
        Effect.gen(function* () {
          const now = yield* next.get(run)
          yield* Effect.forEach(now.steps, (step) => Effect.ignore(submit(step.sessionId!, step.title!)))

          return now
        }),
        ({ status }) => status !== "running",
      )

      assert.strictEqual(done.output, "A1 A2 A3 A4 A5 A6 B1 B2 B3 B4 B5 B6")
      assert.lengthOf(done.steps, 14)
      assert.strictEqual(yield* sessionCount, 14)
      assert.lengthOf(yield* messages, 1)
    }),
  )

  test(
    "gives the same two agents one task after the other, also after a restart",
    Effect.gen(function* () {
      const { lead, sessionStore, working, submit, endTurn, ended, messages, sessionCount } = yield* setup
      const { engine: first, shutDown } = yield* engineOf
      const { workflowRunId: run } = yield* first.run(lead, "turns.js", TURNS)
      const author = (yield* working(run, 1))("Author")
      yield* submit(author, "a draft")
      yield* endTurn(author)
      const reviewer = (yield* working(run, 1))("Reviewer")
      const directory = yield* sessionStore.sessionDirectory(author)
      assert.isDefined(directory)
      assert.strictEqual(yield* sessionStore.sessionDirectory(reviewer), directory)

      yield* submit(reviewer, '{"problems":["a typo","no test"]}')
      yield* endTurn(reviewer)
      yield* working(run, 1)
      assert.lengthOf((yield* first.get(run)).steps, 3)
      yield* shutDown
      yield* submit(author, "a repaired draft")
      yield* endTurn(author)
      yield* TestClock.adjust("1 second")

      const { engine: next } = yield* engineOf
      yield* until(next.get(run), ({ steps }) => steps.length === 4)
      yield* working(run, 1, next)
      yield* submit(reviewer, '{"problems":[]}')
      const done = yield* ended(run, next)
      assert.deepStrictEqual(done.output, { work: "a repaired draft", rounds: 2, open: [] })
      assert.deepStrictEqual(
        done.steps.map(({ sessionId, task }) => [sessionId, task]),
        [
          [author, "Write it"],
          [reviewer, "Review a draft"],
          [author, "Repair a typo, no test"],
          [reviewer, "Review a repaired draft"],
        ],
      )
      assert.strictEqual(yield* sessionCount, 2)
      assert.lengthOf(yield* messages, 1)
    }),
  )

  test(
    "fails a step whose agent does not take its task, also when that is only found after a restart",
    Effect.gen(function* () {
      const { engine, lead, ended, messages, sql } = yield* setup
      const { workflowRunId: run } = yield* engine.run(lead, "review.js", 'return await agent("Do", { harness: "pi" })')
      const done = yield* untilVirtual(engine.get(run), ({ status }) => status !== "running", "1 second")
      assert.strictEqual(done.status, "failed")
      assert.match(done.error!, /reported nothing to vibest within 60 s: pi may be signed out/)
      assert.isBelow(done.updatedAt - done.createdAt, 600_000)
      assert.lengthOf(yield* messages, 1)

      yield* sql`UPDATE workflow_step SET status = 'running', error = NULL`
      yield* sql`UPDATE workflow_run SET status = 'running', error = NULL`
      const { engine: next } = yield* engineOf
      assert.strictEqual((yield* ended(run, next)).error, done.error)
      assert.lengthOf(yield* messages, 1)
    }),
    { promptsIgnored: true, hooked: ["pi"] },
  )

  test(
    "cuts a long output in the message, which names the command that shows it whole",
    Effect.gen(function* () {
      const { engine, lead, ended, messages } = yield* setup
      const { workflowRunId: run } = yield* engine.run(lead, "long.js", 'return "测".repeat(7000)')
      assert.lengthOf((yield* ended(run)).output as string, 7000)
      const [message] = yield* messages
      assert.include(message, "测…\n\nThe outputs: vibest workflow get ")
      assert.isBelow(new TextEncoder().encode(message).byteLength, 21 * 1024)
    }),
  )

  test(
    "fails with the reason and the line when the script does not catch that an agent could not start",
    Effect.gen(function* () {
      const { engine, lead, ended, messages } = yield* setup
      const code = `const plan = "Plan it"\nreturn await agent(plan, { agent: "nobody", title: "Planner" })`
      const { workflowRunId: run } = yield* engine.run(lead, "plan.js", code)
      const done = yield* ended(run)
      assert.strictEqual(done.status, "failed")
      assert.match(done.error!, /^Planner could not start: .*nobody.* \(line 2\)$/s)
      assert.notProperty(done.steps[0]!, "sessionId")
      const [message] = yield* messages
      assert.match(
        message!,
        new RegExp(`^Workflow ${run} failed after .*\\. 1 step, 1 failed\\.\n\nPlanner could not start`),
      )
      assert.isTrue(message!.endsWith(`\n\nThe outputs: vibest workflow get ${run}`))

      const wrong = yield* engine.run(lead, "wrong.js", 'return await agent("Plan it", { modle: "x" })')
      assert.strictEqual((yield* ended(wrong.workflowRunId)).error, 'unknown option "modle" (line 1)')

      const unusable = yield* engine.run(
        lead,
        "if.js",
        'return await agent("Plan it", { schema: { if: {}, then: false } })',
      )

      const refused = yield* ended(unusable.workflowRunId)
      assert.match(refused.error!, /^schema cannot be used: Cannot import JSON Schema keyword "if": /)
      assert.isEmpty(refused.steps)

      const early = yield* engine.run(
        lead,
        "early.js",
        `const author = agent.start({ title: "Author" })\nawait agent("Review it", { worktree: author })`,
      )

      assert.strictEqual(
        (yield* ended(early.workflowRunId)).error,
        'worktree: "Author" has not started; give it a task first (line 2)',
      )
      const broken = yield* Effect.flip(engine.run(lead, "broken.js", "const a = )"))
      assert.match(broken.message, /^broken\.js: SyntaxError: .* \(line 1, col 11\)$/)
    }),
  )

  test(
    "lets eight agents work at once and has at most fifty",
    Effect.gen(function* () {
      const { engine, lead, working, submit } = yield* setup

      const many = (count: number) =>
        `await Promise.all(Array.from({ length: ${count} }, (_, n) => agent("Task", { title: "T" + n, harness: "pi" })))`

      const { workflowRunId: run } = yield* engine.run(lead, "nine.js", many(9))
      const of = yield* working(run, 8)
      yield* settled
      assert.lengthOf((yield* engine.get(run)).steps, 8)
      yield* submit(of("T0"), "Done")
      yield* working(run, 8)
      assert.lengthOf((yield* engine.get(run)).steps, 9)

      const over = yield* engine.run(lead, "many.js", many(51))

      const done = yield* until(
        Effect.gen(function* () {
          const now = yield* engine.get(over.workflowRunId)
          yield* Effect.forEach(now.steps, (step) => Effect.ignore(submit(step.sessionId!, "Done")))

          return now
        }),
        ({ status }) => status !== "running",
      )

      assert.strictEqual(done.status, "failed")
      assert.strictEqual(done.error, "a run has at most 50 agents (line 1)")
      assert.isAtMost(done.steps.length, 8)
    }),
  )

  test(
    "gives an earlier agent another task after the script caught that the run has no room for a new one",
    Effect.gen(function* () {
      const { engine, lead, working, submit, endTurn, ended } = yield* setup

      const code = `const author = agent.start({ title: "Author", harness: "pi" })
await author.ask("Begin")
let last
for (let n = 1; n <= 50; n++) {
  try {
    await agent("Task", { harness: "none" })
  } catch (error) {
    last = error.message
  }
}
return [last, await author.ask("End")]`

      const { workflowRunId: run } = yield* engine.run(lead, "fifty.js", code)
      const author = (yield* working(run, 1))("Author")
      yield* TestClock.adjust("1 second")
      yield* submit(author, "1")
      yield* endTurn(author)
      yield* until(engine.get(run), ({ steps }) => steps.at(-1)?.task === "End")
      yield* working(run, 1)
      yield* submit(author, "2")
      const done = yield* ended(run)
      assert.deepStrictEqual(done.output, ["a run has at most 50 agents", "2"])
      assert.lengthOf(done.steps, 51)
    }),
  )

  test(
    "stops with its working agents when the user says so, and its agents start no workflow",
    Effect.gen(function* () {
      const { engine, lead, sessionStore, working, submit, messages } = yield* setup
      const { workflowRunId: run } = yield* engine.run(lead, "review.js", REVIEWS)
      const of = yield* working(run, 3)
      const refused = yield* Effect.flip(engine.run(of("Review 1"), "review.js", REVIEWS))
      assert.strictEqual(refused._tag, "Forbidden")
      assert.include(refused.message, `belongs to workflow run ${run}`)

      yield* submit(of("Review 1"), '{"verdict":"merge"}')
      const stopped = yield* joinVirtual(engine.stop(run, { type: "user" }))
      assert.strictEqual(stopped.status, "stopped")
      assert.deepStrictEqual(statuses(stopped), ["completed", "stopped", "stopped"])

      for (const title of ["Review 2", "Review 3"]) {
        assert.deepStrictEqual(yield* processEnds(of(title)), ["stopped"])
        assert.isNull((yield* sessionStore.getSession(of(title)))!.endedAt)
      }

      const [message, ...more] = yield* messages
      assert.isEmpty(more)
      assert.match(message!, / was stopped by the user after .*\. 3 steps, 2 stopped\.\n\nThe outputs: /)
      assert.deepStrictEqual(yield* engine.stop(run, { type: "user" }), stopped)
    }),
  )

  test(
    "is stopped without a message when its session is archived",
    Effect.gen(function* () {
      const { engine, lead, sessionStore, working, messages } = yield* setup
      const { workflowRunId: run } = yield* engine.run(lead, "review.js", REVIEWS)
      const of = yield* working(run, 3)
      yield* sessionStore.archive(lead)

      for (const title of ["Review 1", "Review 2", "Review 3"])
        yield* untilVirtual(processEnds(of(title)), (reasons) => reasons.length > 0)
      assert.strictEqual((yield* engine.get(run)).status, "stopped")
      assert.isEmpty(yield* messages)
    }),
  )
})

describe.concurrent("an agent of a workflow that has nothing more to do", () => {
  test(
    "is stopped after the turn in which it submitted, keeps its session, and works on when a message comes",
    Effect.gen(function* () {
      const { engine, lead, sessions, sessionStore, working, submit, endTurn } = yield* setup
      const { workflowRunId: run } = yield* engine.run(lead, "review.js", REVIEWS)
      const of = yield* working(run, 3)
      const [done, waiting] = [of("Review 1"), of("Review 2")]

      yield* TestClock.adjust("1 second")
      yield* submit(done, '{"verdict":"merge"}')
      yield* endTurn(waiting)
      yield* TestClock.adjust("1 minute")
      yield* settled
      assert.isEmpty(yield* processEnds(done))
      assert.isEmpty(yield* processEnds(waiting))

      yield* endTurn(done)
      yield* untilVirtual(processEnds(done), (reasons) => reasons.length > 0)
      assert.deepStrictEqual(yield* processEnds(done), ["stopped"])
      assert.isNull((yield* sessionStore.getSession(done))!.endedAt)

      yield* sessions.send(done, "Which test did you read?")
      yield* until(sessionStore.getSession(done), (row) => row?.process?.endedAt === null && row.openExecution !== null)
      yield* endTurn(done)
      yield* TestClock.adjust("1 minute")
      yield* settled
      assert.deepStrictEqual(yield* processEnds(done), ["stopped"])
    }),
  )

  test(
    "waits for the end of the run when it may get another task, and a task starts it again after the user stopped it",
    Effect.gen(function* () {
      const { engine, lead, sessions, working, submit, endTurn, ended } = yield* setup

      const code = `const author = agent.start({ title: "Author", harness: "pi" })
const parts = await Promise.all(["one", "two"].map((part) => author.ask("Write " + part)))
const problem = await agent("Check " + parts.join(" and "), { title: "Checker", harness: "pi" })
return author.ask("Repair " + problem)`

      const { workflowRunId: run } = yield* engine.run(lead, "parts.js", code)
      const author = (yield* working(run, 1))("Author")
      yield* TestClock.adjust("1 second")
      yield* submit(author, "1")
      yield* endTurn(author)
      yield* working(run, 1)
      assert.lengthOf((yield* engine.get(run)).steps, 2)
      yield* submit(author, "2")
      yield* endTurn(author)

      const checker = (yield* working(run, 1))("Checker")
      yield* TestClock.adjust("1 minute")
      yield* settled
      assert.isEmpty(yield* processEnds(author))
      yield* joinVirtual(sessions.stop(author, { type: "user" }))
      yield* TestClock.adjust("1 second")
      yield* submit(checker, "a typo")

      yield* working(run, 1)
      yield* TestClock.adjust("1 second")
      yield* submit(author, "repaired")
      assert.strictEqual((yield* ended(run)).output, "repaired")
      assert.lengthOf(yield* processEnds(author), 1)
      yield* endTurn(author)
      yield* untilVirtual(processEnds(author), (reasons) => reasons.length > 1)
      assert.deepStrictEqual(yield* processEnds(author), ["stopped", "stopped"])
    }),
  )

  test(
    "does not carry out a task that waited for a place when the user stopped the run, but takes a later message",
    Effect.gen(function* () {
      const { sql, engine, lead, sessions, sessionStore, working, submit, endTurn } = yield* setup
      const admission = yield* Admission.Service

      const code = `const author = agent.start({ title: "Author", harness: "pi" })
await author.ask("Write it")
const problem = await agent("Check it", { title: "Checker", harness: "pi" })
return author.ask("Repair " + problem)`

      const { workflowRunId: run } = yield* engine.run(lead, "waits.js", code)
      const author = (yield* working(run, 1))("Author")
      yield* TestClock.adjust("1 second")
      yield* submit(author, "1")
      yield* endTurn(author)
      const checker = (yield* working(run, 1))("Checker")
      yield* joinVirtual(sessions.stop(author, { type: "user" }))
      yield* admission.configure([{ max: 1 }])
      yield* submit(checker, "a typo")
      yield* until(engine.get(run), ({ steps }) => steps[2]?.task === "Repair a typo")
      assert.deepStrictEqual(statuses(yield* joinVirtual(engine.stop(run, { type: "user" }))), [
        "completed",
        "completed",
        "stopped",
      ])

      yield* admission.configure(undefined)
      yield* TestClock.adjust("1 minute")
      yield* settled
      assert.isNotNull((yield* sessionStore.getSession(author))!.process!.endedAt)

      yield* sessions.send(author, "What did you write?")
      yield* until(
        sessionStore.getSession(author),
        (row) => row?.process?.endedAt === null && row.openExecution !== null,
      )

      yield* endTurn(author)

      const messages = yield* sql<{ status: string }>`SELECT status FROM inbox
        WHERE recipient_session_id = ${author} ORDER BY id`

      assert.deepStrictEqual(
        messages.map((message) => message.status),
        ["delivered", "dropped", "delivered"],
      )
    }),
  )
})
