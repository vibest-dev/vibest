import { assert, describe, it } from "@effect/vitest"
import { Automation } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Duration, Effect } from "effect"
import { TestClock } from "effect/testing"

import { makeHarness, PROJECT_ID, SESSION_ID } from "./automation-harness.ts"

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
                actor: { type: "session", sessionId: SESSION_ID },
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

        const toSession = yield* pauseOnce([SESSION_ID], { type: "send", sessionId: OTHER })
        assert.deepStrictEqual(
          toSession.sent.map((s) => s.id),
          [OTHER],
        )
        assert.include(toSession.sent[0]!.message, "its target repairs it")

        const toForeign = yield* pauseOnce([SESSION_ID], { type: "send", sessionId: OTHER }, FOREIGN)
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
              actor: { type: "session", sessionId: SESSION_ID },
              trigger,
              ...prompt({ type: "send", sessionId: FOREIGN }),
            })
            .pipe(Effect.flip)

          assert.strictEqual(refusedAtCreate._tag, "InvalidAutomation")
          assert.include(refusedAtCreate.message, `${FOREIGN} belongs to another project`)

          const created = yield* automation.create({
            name: "a",
            projectId: PROJECT_ID,
            actor: { type: "session", sessionId: SESSION_ID },
            trigger,
            ...prompt({ type: "send", sessionId: OTHER }),
          })

          const refusedAtUpdate = yield* automation
            .update(created.automationId, { target: { type: "send", sessionId: FOREIGN } })
            .pipe(Effect.flip)

          assert.strictEqual(refusedAtUpdate._tag, "InvalidAutomation")

          yield* automation.runNow(created.automationId)
          assert.deepStrictEqual(harness.sent[0], {
            id: OTHER,
            message: "go",
            request: `aut:${created.automationId}:1`,
            sender: { type: "session", sessionId: SESSION_ID },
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
            ...prompt({ type: "send", sessionId: OTHER }),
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
          actor: { type: "session", sessionId: SESSION_ID },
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
            actor: { type: "session", sessionId: SESSION_ID },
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
            actor: { type: "session", sessionId: SESSION_ID },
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

          assert.include(notice, `vibest automation update ${created.automationId} --send-to <session>`)
          assert.include(notice, `vibest automation resume ${created.automationId}`)
          assert.notInclude(notice, "--code-file")

          yield* automation.update(created.automationId, { target: { type: "send", sessionId: OTHER } })
          yield* automation.resume(created.automationId)
          const ran = yield* automation.runNow(created.automationId)

          assert.strictEqual(ran.status, "active")
          assert.strictEqual(ran.lastOutcome, "fired")
          assert.deepStrictEqual(harness.sent.at(-1), {
            id: OTHER,
            message: "from the gate",
            request: `aut:${created.automationId}:1:send`,
            sender: { type: "session", sessionId: SESSION_ID },
          })
        }).pipe(Effect.provide(harness.layer))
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
              actor: { type: "session", sessionId: SESSION_ID },
              trigger,
              action: { type: "prompt", prompt: "go" },
              target: { type: "send", sessionId },
            }) as const

          yield* twoProjects

          const ambiguous = yield* automation.create(prompt(AMBIGUOUS)).pipe(Effect.flip)
          assert.strictEqual(ambiguous._tag, "InvalidAutomation")
          assert.include(ambiguous.message, `${AMBIGUOUS} matches ${SESSION_ID}, ${OTHER}, ${FOREIGN}`)

          const unknown = yield* automation.create(prompt(UNKNOWN)).pipe(Effect.flip)
          assert.strictEqual(unknown._tag, "InvalidAutomation")
          assert.include(unknown.message, `no session ${UNKNOWN}`)

          const foreign = yield* automation.create(prompt(FOREIGN_PREFIX)).pipe(Effect.flip)
          assert.strictEqual(foreign._tag, "InvalidAutomation")
          assert.include(foreign.message, `${FOREIGN} belongs to another project`)

          const created = yield* automation.create(prompt(OTHER_PREFIX))
          assert.deepStrictEqual(created.target, { type: "send", sessionId: OTHER_PREFIX })

          yield* automation.runNow(created.automationId)
          assert.deepStrictEqual(harness.sent[0], {
            id: OTHER,
            message: "go",
            request: `aut:${created.automationId}:1`,
            sender: { type: "session", sessionId: SESSION_ID },
          })

          const updated = yield* automation.update(created.automationId, {
            target: { type: "send", sessionId: LEAD_PREFIX },
          })

          assert.deepStrictEqual(updated.target, { type: "send", sessionId: LEAD_PREFIX })
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[1]!.id, SESSION_ID)
          assert.strictEqual(harness.sent[1]!.request, `aut:${created.automationId}:2`)

          const exact = yield* automation.update(created.automationId, {
            target: { type: "send", sessionId: OTHER },
          })

          assert.deepStrictEqual(exact.target, { type: "send", sessionId: OTHER })
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[2]!.id, OTHER)
          assert.strictEqual(harness.sent[2]!.request, `aut:${created.automationId}:3`)

          yield* retarget(created.automationId, OTHER_PREFIX)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, {
            type: "send",
            sessionId: OTHER_PREFIX,
          })
          yield* automation.runNow(created.automationId)
          assert.strictEqual(harness.sent[3]!.id, OTHER)
          assert.strictEqual(harness.sent[3]!.request, `aut:${created.automationId}:4`)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, {
            type: "send",
            sessionId: OTHER_PREFIX,
          })

          yield* retarget(created.automationId, AMBIGUOUS)
          const paused = yield* automation.runNow(created.automationId)
          assert.strictEqual(paused.status, "paused")
          assert.include(paused.lastOutput ?? "", `${AMBIGUOUS} matches ${SESSION_ID}, ${OTHER}, ${FOREIGN}`)

          const refusedUpdate = yield* automation
            .update(created.automationId, { target: { type: "send", sessionId: FOREIGN_PREFIX } })
            .pipe(Effect.flip)

          assert.strictEqual(refusedUpdate._tag, "InvalidAutomation")
          assert.include(refusedUpdate.message, `${FOREIGN} belongs to another project`)
          assert.deepStrictEqual((yield* automation.get(created.automationId)).target, {
            type: "send",
            sessionId: AMBIGUOUS,
          })

          const second = yield* automation.create(prompt(OTHER))
          yield* retarget(second.automationId, UNKNOWN)
          const gone = yield* automation.runNow(second.automationId)
          assert.strictEqual(gone.status, "paused")
          assert.include(gone.lastOutput ?? "", `no session ${UNKNOWN}`)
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
          actor: { type: "session", sessionId: SESSION_ID },
          trigger: { type: "every", every: "1 minute" },
          action: { type: "prompt", prompt: "go" },
          target: { type: "send", sessionId: OTHER_PREFIX },
        })

        yield* TestClock.adjust(Duration.minutes(1))
        const after1 = yield* automation.get(created.automationId)
        assert.strictEqual(after1.runCount, 1)
        assert.strictEqual(after1.lastOutcome, "fired")
        assert.deepStrictEqual(harness.sent[0], {
          id: OTHER,
          message: "go",
          request: `aut:${created.automationId}:1`,
          sender: { type: "session", sessionId: SESSION_ID },
        })

        yield* sql`INSERT INTO inbox (
          recipient_session_id, id, sender_type, sender_key, text, request_id, status
        ) VALUES (${OTHER}, 1, 'session', ${SESSION_ID}, 'go', ${harness.sent[0]!.request!}, 'pending')`

        yield* TestClock.adjust(Duration.minutes(1))
        const after2 = yield* automation.get(created.automationId)
        assert.strictEqual(after2.runCount, 1)
        assert.strictEqual(after2.lastOutcome, "skipped")
        assert.strictEqual(harness.sent.length, 1)
        assert.deepStrictEqual(after2.target, { type: "send", sessionId: OTHER_PREFIX })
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
          actor: { type: "session", sessionId: SESSION_ID },
          trigger: { type: "every", every: "1 hour" },
          action: { type: "code", code: "return 42" },
          target: { type: "send", sessionId: OTHER_PREFIX },
        })

        const paused = yield* automation.runNow(created.automationId)

        assert.strictEqual(paused.status, "paused")
        assert.deepStrictEqual(
          harness.sent.map((sent) => sent.id),
          [OTHER],
        )
        assert.include(harness.sent[0]!.message, "its target repairs it")
        assert.deepStrictEqual(created.target, { type: "send", sessionId: OTHER_PREFIX })
      }).pipe(Effect.provide(harness.layer))
    }),
  )
})
