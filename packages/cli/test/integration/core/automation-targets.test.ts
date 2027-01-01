import { assert, describe, it } from "@effect/vitest"
import { Automation } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Duration, Effect } from "effect"
import { TestClock } from "effect/testing"

import { creator, makeHarness, PROJECT_ID, SESSION_ID, sendTarget } from "./automation-harness.ts"

const OTHER = "ses_000000000002SessionOtherAA"
const FOREIGN = "ses_000000000006SessionForeign"
const ELSEWHERE = "prj_000000000002ProjectBBBBBBB"
const OTHER_PREFIX = "ses_000000000002"
const LEAD_PREFIX = "ses_000000000001"
const AMBIGUOUS = "ses_00000000000"
const UNKNOWN = "ses_000000000009"
const FOREIGN_PREFIX = "ses_000000000006"

const twoProjects = Effect.gen(function* () {
  const bus = yield* Bus.Service

  const session = (sessionId: string, project: string) =>
    bus.publish(SessionEvent.Created, {
      sessionId,
      projectId: project,
      agent: "general",
      title: sessionId,
      directory: "/tmp/worktree",
      harness: "claude",
      runtime: "herdr",
    })

  yield* bus.transaction(
    Effect.all([
      bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/project", repositories: [] }),
      bus.publish(ProjectEvent.Created, { projectId: ELSEWHERE, directory: "/tmp/elsewhere", repositories: [] }),
      session(SESSION_ID, PROJECT_ID),
      session(OTHER, PROJECT_ID),
      session(FOREIGN, ELSEWHERE),
    ]),
  )
})

const retarget = (id: string, sessionId: string) =>
  Effect.flatMap(
    Database.Service,
    ({ sql }) => sql`UPDATE automation SET target = json_set(target, '$.sessionId', ${sessionId}) WHERE id = ${id}`,
  )

describe("Automation targets", () => {
  it.effect("keeps a qualified saved target inspectable but never delivers to the creator in its place", () =>
    Effect.gen(function* () {
      const harness = makeHarness()
      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service
        yield* twoProjects

        const job = yield* automation.create({
          name: "local",
          projectId: PROJECT_ID,
          actor: creator,
          trigger: { type: "every", every: "1 minute" },
          action: { type: "prompt", prompt: "never fall back" },
          target: sendTarget(OTHER),
        })

        const qualified = "same/" + OTHER
        yield* retarget(job.automationId, qualified)
        const paused = yield* automation.runNow(job.automationId)
        assert.strictEqual(paused.status, "paused")
        assert.include(paused.invalidTarget ?? "", qualified)
        assert.isUndefined(paused.target)
        assert.strictEqual((yield* Effect.flip(automation.resume(job.automationId)))._tag, "InvalidAutomation")
        assert.isFalse(harness.sent.some((s) => s.message === "never fall back"))
        const repaired = yield* automation.update(job.automationId, { target: sendTarget(OTHER_PREFIX) })
        assert.isUndefined(repaired.invalidTarget)
        yield* automation.runNow(job.automationId)
        assert.strictEqual(harness.sent.at(-1)?.id, OTHER)
      }).pipe(Effect.provide(harness.layer))
    }),
  )
  it.effect(
    "a paused code automation tells its live creator only, its target when the creator is gone, and never a target in another project",
    () =>
      Effect.gen(function* () {
        const pauseOnce = (missing: ReadonlyArray<string>, to: AutomationSchema.Target, movedTo?: string) =>
          Effect.gen(function* () {
            const harness = makeHarness({
              missing,
              executeCode: () =>
                Effect.succeed({
                  outcome: "succeeded",
                  value: 42,
                  logs: [],
                  calls: [],
                  storeWrites: { set: {}, delete: [] },
                }),
            })

            return yield* Effect.gen(function* () {
              const automation = yield* Automation.Service

              yield* twoProjects

              const created = yield* automation.create({
                name: "gate",
                projectId: PROJECT_ID,
                actor: creator,
                trigger: { type: "every", every: "1 hour" },
                action: { type: "code", code: "return 42" },
                target: to,
              })

              if (movedTo !== undefined) yield* retarget(created.automationId, movedTo)
              const paused = yield* automation.runNow(created.automationId)

              assert.strictEqual(paused.status, "paused")

              return { id: created.automationId, sent: harness.sent, ran: harness.ran }
            }).pipe(Effect.provide(harness.layer))
          })

        const creatorLive = yield* pauseOnce([], { type: "run", agent: "general" })
        assert.deepStrictEqual(
          creatorLive.sent.map((s) => s.id),
          [SESSION_ID],
        )
        assert.strictEqual(creatorLive.ran.length, 0)
        assert.include(creatorLive.sent[0]!.message, `vibest automation update ${creatorLive.id}`)

        const toSession = yield* pauseOnce([SESSION_ID], sendTarget(OTHER))
        assert.deepStrictEqual(
          toSession.sent.map((s) => s.id),
          [OTHER],
        )
        assert.include(toSession.sent[0]!.message, "its target repairs it")

        const toForeign = yield* pauseOnce([SESSION_ID], sendTarget(OTHER), FOREIGN)
        assert.deepStrictEqual(toForeign.sent, [])
      }),
  )

  it.effect(
    "a prompt automation sends only to a session of its own project, checked at create, update and every delivery, and carries who created it",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness()

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const trigger = { type: "every", every: "1 hour" } as const

          const prompt = (target: AutomationSchema.Target) =>
            ({ action: { type: "prompt", prompt: "go" }, target }) as const

          yield* twoProjects

          const refusedAtCreate = yield* automation
            .create({
              name: "r",
              projectId: PROJECT_ID,
              actor: creator,
              trigger,
              ...prompt(sendTarget(FOREIGN)),
            })
            .pipe(Effect.flip)

          assert.strictEqual(refusedAtCreate._tag, "InvalidAutomation")
          assert.include(refusedAtCreate.message, `${FOREIGN} belongs to another project`)

          const created = yield* automation.create({
            name: "a",
            projectId: PROJECT_ID,
            actor: creator,
            trigger,
            ...prompt(sendTarget(OTHER)),
          })

          const refusedAtUpdate = yield* automation
            .update(created.automationId, { target: sendTarget(FOREIGN) })
            .pipe(Effect.flip)

          assert.strictEqual(refusedAtUpdate._tag, "InvalidAutomation")

          yield* automation.runNow(created.automationId)
          assert.deepStrictEqual(harness.sent[0], {
            id: OTHER,
            message: "go",
            request: `aut:${created.automationId}:1`,
            sender: creator,
          })

          yield* retarget(created.automationId, FOREIGN)
          const paused = yield* automation.runNow(created.automationId)

          assert.strictEqual(paused.status, "paused")
          assert.include(paused.lastOutput ?? "", "belongs to another project")
          assert.deepStrictEqual(
            harness.sent.map((s) => s.id),
            [OTHER, SESSION_ID],
          )
          assert.deepStrictEqual(harness.sent[1]!.sender, { type: "vibest" })

          const byUser = yield* automation.create({
            name: "u",
            projectId: PROJECT_ID,
            actor: { type: "user" },
            trigger,
            ...prompt(sendTarget(OTHER)),
          })

          yield* automation.runNow(byUser.automationId)
          assert.deepStrictEqual(harness.sent[2]!.sender, { type: "user" })

          const agentByUser = yield* automation
            .create({
              name: "u",
              projectId: PROJECT_ID,
              actor: { type: "user" },
              trigger,
              ...prompt({ type: "run", agent: "general" }),
            })
            .pipe(Effect.flip)

          assert.strictEqual(agentByUser._tag, "InvalidAutomation")
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect("a paused prompt automation with an agent target starts no session to relay its notice", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ missing: [SESSION_ID], failRun: true })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        yield* twoProjects

        const created = yield* automation.create({
          name: "a",
          projectId: PROJECT_ID,
          actor: creator,
          trigger: { type: "every", every: "1 hour" },
          action: { type: "prompt", prompt: "go" },
          target: { type: "run", agent: "general" },
        })

        const paused = yield* automation.runNow(created.automationId)

        assert.strictEqual(paused.status, "paused")
        assert.deepStrictEqual(harness.ran, [])
        assert.deepStrictEqual(harness.sent, [])
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect(
    "an agent run starts in the creating session's worktree, and once that session is archived the automation pauses instead of running",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness()

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service

          yield* bus.transaction(
            Effect.andThen(
              bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/project", repositories: [] }),
              bus.publish(SessionEvent.Created, {
                sessionId: SESSION_ID,
                projectId: PROJECT_ID,
                agent: "lead",
                title: "lead",
                directory: "/tmp/worktree",
                harness: "claude",
                runtime: "herdr",
              }),
            ),
          )

          const created = yield* automation.create({
            name: "s",
            projectId: PROJECT_ID,
            actor: creator,
            trigger: { type: "every", every: "1 hour" },
            action: { type: "prompt", prompt: "go" },
            target: { type: "run", agent: "general" },
          })

          yield* automation.runNow(created.automationId)
          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          const paused = yield* automation.runNow(created.automationId)

          assert.strictEqual(paused.status, "paused")
          assert.include(
            paused.lastOutput ?? "",
            `The session that created this automation (${SESSION_ID}) no longer exists`,
          )
          assert.deepStrictEqual(
            harness.ran.map((run) => run.root),
            ["/tmp/worktree"],
          )
        }).pipe(Effect.provide(harness.layer))
      }),
  )
  it.effect(
    "a code automation whose agent target lost its creating session goes to the user's attention queue with the steps that work, and following them makes it run again",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness({
          missing: [SESSION_ID],
          executeCode: () =>
            Effect.succeed({
              outcome: "succeeded",
              value: { send: { prompt: "from the gate" } },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            }),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service

          yield* twoProjects

          const created = yield* automation.create({
            name: "gate",
            projectId: PROJECT_ID,
            actor: creator,
            trigger: { type: "every", every: "1 hour" },
            action: { type: "code", code: "return { send: { prompt: 'from the gate' } }" },
            target: { type: "run", agent: "general" },
          })

          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          const paused = yield* automation.runNow(created.automationId)

          assert.strictEqual(paused.status, "paused")
          assert.deepStrictEqual(harness.ran, [])

          const [{ summary: notice } = { summary: "" }] = yield* Effect.flatMap(
            Database.Service,
            ({ sql }) => sql<{ summary: string }>`SELECT summary FROM attention WHERE project_id = ${PROJECT_ID}`,
          )

          assert.include(notice, `vibest automation update ${created.automationId} --session <session>`)
          assert.include(notice, `vibest automation resume ${created.automationId}`)
          assert.notInclude(notice, "--code-file")

          yield* automation.update(created.automationId, { target: sendTarget(OTHER) })
          yield* automation.resume(created.automationId)
          const ran = yield* automation.runNow(created.automationId)

          assert.strictEqual(ran.status, "active")
          assert.strictEqual(ran.lastOutcome, "fired")
          assert.deepStrictEqual(harness.sent.at(-1), {
            id: OTHER,
            message: "from the gate",
            request: `aut:${created.automationId}:1:send`,
            sender: creator,
          })
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect(
    "an automation that only archived sessions could receive pauses without asking the user; any other pause nobody can take asks",
    () =>
      Effect.gen(function* () {
        const sessionsGone = [SESSION_ID, OTHER]

        const itemsAfterPause = (input: {
          readonly action: AutomationSchema.StoredAction
          readonly archive: ReadonlyArray<string>
          readonly actor?: AutomationSchema.Actor
          readonly target?: AutomationSchema.Target
          readonly returns?: AutomationSchema.Target
        }) =>
          Effect.gen(function* () {
            const harness = makeHarness({
              missing: sessionsGone,
              executeCode: () =>
                Effect.succeed({
                  outcome: "succeeded",
                  value: {
                    send: {
                      prompt: "the build is done",
                      ...(input.returns !== undefined && { target: input.returns }),
                    },
                  },
                  logs: [],
                  calls: [],
                  storeWrites: { set: {}, delete: [] },
                }),
            })

            return yield* Effect.gen(function* () {
              const automation = yield* Automation.Service
              const bus = yield* Bus.Service
              const { sql } = yield* Database.Service
              yield* twoProjects

              const { automationId } = yield* automation.create({
                name: "gate",
                projectId: PROJECT_ID,
                actor: input.actor ?? creator,
                trigger: { type: "every", every: "1 minute" },
                action: input.action,
                ...(input.target !== undefined && { target: input.target }),
              })

              yield* bus.transaction(
                Effect.forEach(input.archive, (sessionId) => bus.publish(SessionEvent.Archived, { sessionId })),
              )
              yield* TestClock.adjust(Duration.minutes(1))
              assert.strictEqual((yield* automation.get(automationId)).status, "paused")
              assert.deepStrictEqual([harness.sent, harness.ran], [[], []])

              return (yield* sql`SELECT id FROM attention`).length
            }).pipe(Effect.provide(harness.layer))
          })

        const script = { type: "code", code: "return { send: { prompt: 'the build is done' } }" } as const
        const prompt = { type: "prompt", prompt: "go" } as const
        const toOther = sendTarget(OTHER)
        const agent = { type: "run", agent: "general" } as const

        assert.deepStrictEqual(
          yield* Effect.all({
            script: itemsAfterPause({ action: script, archive: [SESSION_ID] }),
            prompt: itemsAfterPause({ action: prompt, archive: [SESSION_ID] }),
            promptToArchived: itemsAfterPause({ action: prompt, archive: sessionsGone, target: toOther }),
            scriptToArchived: itemsAfterPause({ action: script, archive: sessionsGone, returns: toOther }),
          }),
          { script: 0, prompt: 0, promptToArchived: 0, scriptToArchived: 0 },
        )
        assert.deepStrictEqual(
          yield* Effect.all({
            creatorNotArchived: itemsAfterPause({ action: prompt, archive: [] }),
            targetNotArchived: itemsAfterPause({ action: prompt, archive: [SESSION_ID], target: toOther }),
            scriptTargetNotArchived: itemsAfterPause({ action: script, archive: [SESSION_ID], returns: toOther }),
            scriptStartsAgent: itemsAfterPause({ action: script, archive: [SESSION_ID], returns: agent }),
            byUser: itemsAfterPause({ action: prompt, archive: [OTHER], actor: { type: "user" }, target: toOther }),
          }),
          { creatorNotArchived: 1, targetNotArchived: 1, scriptTargetNotArchived: 1, scriptStartsAgent: 1, byUser: 1 },
        )
      }),
  )

  it.effect(
    "a unique local session prefix is kept as given and delivery, update and a previously saved target send the session id it resolved to",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness()

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const trigger = { type: "every", every: "1 hour" } as const

          const prompt = (sessionId: string) =>
            ({
              name: "p",
              projectId: PROJECT_ID,
              actor: creator,
              trigger,
              action: { type: "prompt", prompt: "go" },
              target: sendTarget(sessionId),
            }) as const

          yield* twoProjects

          const ambiguous = yield* automation.create(prompt(AMBIGUOUS)).pipe(Effect.flip)
          assert.strictEqual(ambiguous._tag, "InvalidAutomation")
          assert.include(ambiguous.message, `${AMBIGUOUS} matches ${SESSION_ID}, ${OTHER}, ${FOREIGN}`)

          const unknown = yield* automation.create(prompt(UNKNOWN)).pipe(Effect.flip)
          assert.strictEqual(unknown._tag, "InvalidAutomation")
          assert.include(unknown.message, `No session ${UNKNOWN} here`)

          const foreign = yield* automation.create(prompt(FOREIGN_PREFIX)).pipe(Effect.flip)
          assert.strictEqual(foreign._tag, "InvalidAutomation")
          assert.include(foreign.message, `${FOREIGN} belongs to another project`)

          const created = yield* automation.create(prompt(OTHER_PREFIX))
          assert.deepStrictEqual(created.target, sendTarget(OTHER_PREFIX))

          yield* automation.runNow(created.automationId)
          assert.deepStrictEqual(harness.sent[0], {
            id: OTHER,
            message: "go",
            request: `aut:${created.automationId}:1`,
            sender: creator,
          })

          const updated = yield* automation.update(created.automationId, {
            target: sendTarget(LEAD_PREFIX),
          })

          assert.deepStrictEqual(updated.target, sendTarget(LEAD_PREFIX))
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[1]!.id, SESSION_ID)
          assert.strictEqual(harness.sent[1]!.request, `aut:${created.automationId}:2`)

          const exact = yield* automation.update(created.automationId, {
            target: sendTarget(OTHER),
          })

          assert.deepStrictEqual(exact.target, sendTarget(OTHER))
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[2]!.id, OTHER)
          assert.strictEqual(harness.sent[2]!.request, `aut:${created.automationId}:3`)

          yield* retarget(created.automationId, OTHER_PREFIX)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, sendTarget(OTHER_PREFIX))
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[3]!.id, OTHER)
          assert.strictEqual(harness.sent[3]!.request, `aut:${created.automationId}:4`)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, sendTarget(OTHER_PREFIX))

          yield* retarget(created.automationId, AMBIGUOUS)
          const paused = yield* automation.runNow(created.automationId)
          assert.strictEqual(paused.status, "paused")
          assert.include(paused.lastOutput ?? "", `${AMBIGUOUS} matches ${SESSION_ID}, ${OTHER}, ${FOREIGN}`)

          const refusedUpdate = yield* automation
            .update(created.automationId, { target: sendTarget(FOREIGN_PREFIX) })
            .pipe(Effect.flip)

          assert.strictEqual(refusedUpdate._tag, "InvalidAutomation")
          assert.include(refusedUpdate.message, `${FOREIGN} belongs to another project`)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, sendTarget(AMBIGUOUS))

          const second = yield* automation.create(prompt(OTHER))
          yield* retarget(second.automationId, UNKNOWN)
          const gone = yield* automation.runNow(second.automationId)
          assert.strictEqual(gone.status, "paused")
          assert.include(gone.lastOutput ?? "", `No session ${UNKNOWN} here`)
          assert.deepStrictEqual(
            harness.sent.map((sent) => sent.id).filter((id) => id !== SESSION_ID && id !== OTHER),
            [],
          )
        }).pipe(Effect.provide(harness.layer))
      }),
  )

  it.effect("an unread prompt to a prefix target coalesces on the resolved session id", () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service
        const { sql } = yield* Database.Service

        yield* twoProjects

        const created = yield* automation.create({
          name: "unread",
          projectId: PROJECT_ID,
          actor: creator,
          trigger: { type: "every", every: "1 minute" },
          action: { type: "prompt", prompt: "go" },
          target: sendTarget(OTHER_PREFIX),
        })

        yield* TestClock.adjust(Duration.minutes(1))
        const after1 = yield* automation.get(created.automationId)
        assert.strictEqual(after1.runCount, 1)
        assert.strictEqual(after1.lastOutcome, "fired")
        assert.deepStrictEqual(harness.sent[0], {
          id: OTHER,
          message: "go",
          request: `aut:${created.automationId}:1`,
          sender: creator,
        })

        yield* sql`INSERT INTO inbox (
          recipient_session_id, id, sender_type,sender_session_id,source_environment_id,text, request_id, status
        ) VALUES (${OTHER}, 1, 'session', ${SESSION_ID},${creator.environmentId}, 'go', ${harness.sent[0]!.request!}, 'pending')`

        yield* TestClock.adjust(Duration.minutes(1))
        const after2 = yield* automation.get(created.automationId)
        assert.strictEqual(after2.runCount, 1)
        assert.strictEqual(after2.lastOutcome, "skipped")
        assert.strictEqual(harness.sent.length, 1)
        assert.deepStrictEqual(after2.target, sendTarget(OTHER_PREFIX))
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect("a pause notice for a prefix target is sent to the session that prefix resolved to", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        missing: [SESSION_ID],
        executeCode: () =>
          Effect.succeed({
            outcome: "succeeded",
            value: 42,
            logs: [],
            calls: [],
            storeWrites: { set: {}, delete: [] },
          }),
      })

      yield* Effect.gen(function* () {
        const automation = yield* Automation.Service

        yield* twoProjects

        const created = yield* automation.create({
          name: "gate",
          projectId: PROJECT_ID,
          actor: creator,
          trigger: { type: "every", every: "1 hour" },
          action: { type: "code", code: "return 42" },
          target: sendTarget(OTHER_PREFIX),
        })

        const paused = yield* automation.runNow(created.automationId)

        assert.strictEqual(paused.status, "paused")
        assert.deepStrictEqual(
          harness.sent.map((sent) => sent.id),
          [OTHER],
        )
        assert.include(harness.sent[0]!.message, "its target repairs it")
        assert.deepStrictEqual(created.target, sendTarget(OTHER_PREFIX))
      }).pipe(Effect.provide(harness.layer))
    }),
  )

  it.effect(
    "same keeps one lasting session across runs even after creator is archived, replaces it when archived or another agent is named, and skips scheduled runs (scripts too) while busy",
    () =>
      Effect.gen(function* () {
        const createdRuns: Array<{ readonly sessionId: string; readonly agent: string }> = []
        let scriptCalls = 0

        const harness = makeHarness({
          executeCode: (request) => {
            scriptCalls += 1
            const input = request.bindings?.input as { readonly state: { n?: number } | null }
            const n = (input.state?.n ?? 0) + 1

            return Effect.succeed({
              outcome: "succeeded",
              value: { state: { n }, send: { prompt: `gate round ${n}` } },
              logs: [],
              calls: [],
              storeWrites: { set: {}, delete: [] },
            })
          },
          onRun: (record) =>
            Effect.sync(() => {
              createdRuns.push({ sessionId: record.sessionId, agent: record.agent ?? "general" })
            }),
        })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service
          const { sql } = yield* Database.Service

          const recordCreatedSessions = Effect.gen(function* () {
            for (const entry of createdRuns.splice(0)) {
              yield* bus.transaction(
                bus.publish(SessionEvent.Created, {
                  sessionId: entry.sessionId,
                  projectId: PROJECT_ID,
                  parentSessionId: SESSION_ID,
                  agent: entry.agent,
                  title: "nightly",
                  directory: "/tmp/worktree",
                  harness: "claude",
                  runtime: "herdr",
                }),
              )
            }
          })

          yield* twoProjects

          const job = yield* automation.create({
            name: "nightly",
            projectId: PROJECT_ID,
            actor: creator,
            trigger: { type: "every", every: "1 minute" },
            action: { type: "prompt", prompt: "check" },
            target: { type: "run", agent: "general", session: "same" },
          })

          assert.isUndefined(job.agentSessionId)

          const round1 = yield* automation.runNow(job.automationId)
          yield* recordCreatedSessions
          assert.strictEqual(harness.ran.length, 1)
          const firstSession = harness.ran[0]!.sessionId
          assert.strictEqual(round1.agentSessionId, firstSession)
          assert.deepStrictEqual(round1.target, { type: "run", agent: "general", session: "same" })

          const round2 = yield* automation.runNow(job.automationId)
          assert.strictEqual(harness.ran.length, 1)
          assert.strictEqual(round2.agentSessionId, firstSession)
          assert.deepStrictEqual(harness.sent.at(-1), {
            id: firstSession,
            message: "check",
            request: `aut:${job.automationId}:2`,
            sender: creator,
          })

          yield* sql`INSERT INTO execution (session_id, id, allocated_at, owner) VALUES (${firstSession}, 1, 1, 1)`
          yield* TestClock.adjust(Duration.minutes(1))
          const skippedPrompt = yield* automation.get(job.automationId)
          assert.strictEqual(skippedPrompt.lastOutcome, "skipped")
          assert.strictEqual(skippedPrompt.runCount, 2)
          assert.strictEqual(harness.sent.length, 1)

          const manualWhileBusy = yield* automation.runNow(job.automationId)
          assert.strictEqual(manualWhileBusy.lastOutcome, "fired")
          assert.strictEqual(manualWhileBusy.runCount, 3)
          assert.strictEqual(harness.sent.length, 2)
          assert.strictEqual(harness.sent.at(-1)?.id, firstSession)

          yield* sql`UPDATE execution SET owner = 0, outcome = 'completed', ended_at = 2 WHERE session_id = ${firstSession} AND id = 1`

          const scriptJob = yield* automation.create({
            name: "gated",
            projectId: PROJECT_ID,
            actor: creator,
            trigger: { type: "every", every: "1 minute" },
            action: { type: "code", code: "return { send: { prompt: 'hi' } }" },
            target: { type: "run", agent: "general", session: "same" },
          })

          const gate1 = yield* automation.runNow(scriptJob.automationId)
          yield* recordCreatedSessions
          const gateSession = gate1.agentSessionId!
          assert.strictEqual(scriptCalls, 1)
          assert.deepStrictEqual(gate1.state, { n: 1 })

          yield* sql`INSERT INTO execution (session_id, id, allocated_at, owner) VALUES (${gateSession}, 1, 1, 1)`
          yield* TestClock.adjust(Duration.minutes(1))
          const skippedGate = yield* automation.get(scriptJob.automationId)
          assert.strictEqual(skippedGate.lastOutcome, "skipped")
          assert.strictEqual(scriptCalls, 1)
          assert.deepStrictEqual(skippedGate.state, { n: 1 })

          yield* sql`UPDATE execution SET owner = 0, outcome = 'completed', ended_at = 2 WHERE session_id = ${gateSession} AND id = 1`

          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: firstSession }))
          const replaced = yield* automation.runNow(job.automationId)
          yield* recordCreatedSessions
          assert.strictEqual(harness.ran.length, 3)
          const secondSession = harness.ran[2]!.sessionId
          assert.notStrictEqual(secondSession, firstSession)
          assert.strictEqual(replaced.agentSessionId, secondSession)

          const retargetedAgent = yield* automation.update(job.automationId, {
            target: { type: "run", agent: "reviewer", session: "same" },
          })

          assert.isUndefined(retargetedAgent.agentSessionId)
          const reviewerRound = yield* automation.runNow(job.automationId)
          yield* recordCreatedSessions
          assert.strictEqual(harness.ran.length, 4)
          assert.strictEqual(harness.ran[3]!.agent, "reviewer")
          const reviewerSession = harness.ran[3]!.sessionId
          assert.strictEqual(reviewerRound.agentSessionId, reviewerSession)

          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          const afterCreatorArchived = yield* automation.runNow(job.automationId)
          assert.strictEqual(afterCreatorArchived.status, "active")
          assert.strictEqual(afterCreatorArchived.lastOutcome, "fired")
          assert.strictEqual(harness.sent.at(-1)?.id, reviewerSession)

          const clearedBySend = yield* automation.update(job.automationId, { target: sendTarget(OTHER) })
          assert.isUndefined(clearedBySend.agentSessionId)
        }).pipe(Effect.provide(harness.layer))
      }),
  )
})
