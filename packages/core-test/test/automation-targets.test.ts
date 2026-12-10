import { assert, describe, it } from "@effect/vitest"
import { Automation } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect } from "effect"

import { makeHarness, PROJECT_ID, SESSION_ID } from "./automation-harness.ts"

describe("Automation targets", () => {
  it.effect(
    "an automation whose creator is archived pauses with a notice that says it cannot be repaired and gives remove and create",
    () =>
      Effect.gen(function* () {
        const OTHER = "ses_000000000002SessionOtherAA"
        const harness = makeHarness({ missing: [SESSION_ID] })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service

          yield* bus.transaction(
            Effect.all([
              bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/a", repositories: [] }),
              bus.publish(SessionEvent.Created, {
                sessionId: SESSION_ID,
                project: PROJECT_ID,
                agent: "lead",
                name: "lead",
                directory: "/tmp/worktree",
                harness: "claude",
                runtime: "herdr",
              }),
              bus.publish(SessionEvent.Created, {
                sessionId: OTHER,
                project: PROJECT_ID,
                agent: "general",
                name: "other",
                directory: "/tmp/other",
                harness: "claude",
                runtime: "herdr",
              }),
            ]),
          )

          const created = yield* automation.create({
            name: "nightly check",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger: { type: "every", every: "1 hour" },
            action: { type: "prompt", prompt: "check it", to: { sessionId: OTHER } },
          })

          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          const paused = yield* automation.runNow(created.id)

          assert.strictEqual(paused.status, "paused")
          assert.deepStrictEqual(
            harness.sent.map((s) => s.id),
            [OTHER],
          )
          const notice = harness.sent[0]!.message

          assert.include(notice, "cannot be repaired")
          assert.include(notice, `vibest automation remove ${created.id}`)
          assert.include(
            notice,
            `vibest automation create 'nightly check' --every '1 hour' --prompt 'check it' --to ${OTHER}`,
          )
          assert.notInclude(notice, "automation resume")
        }).pipe(Effect.provide(harness.layer))
      }),
  )
  it.effect(
    "a paused code automation tells its live creator only, and its target session when the creator is gone",
    () =>
      Effect.gen(function* () {
        const OTHER = "ses_000000000002SessionOtherAA"
        const FOREIGN = "ses_000000000006SessionForeign"
        const ELSEWHERE = "prj_000000000002ProjectBBBBBBB"

        const pauseOnce = (missing: ReadonlyArray<string>, to: AutomationSchema.Target) =>
          Effect.gen(function* () {
            const harness = makeHarness({
              missing,
              executeCode: () =>
                Effect.succeed({ ok: true, value: 42, logs: [], calls: [], storeWrites: { set: {}, delete: [] } }),
            })

            return yield* Effect.gen(function* () {
              const automation = yield* Automation.Service
              const bus = yield* Bus.Service

              const session = (sessionId: string, project: string) =>
                bus.publish(SessionEvent.Created, {
                  sessionId,
                  project,
                  agent: "general",
                  name: sessionId,
                  directory: "/tmp/worktree",
                  harness: "claude",
                  runtime: "herdr",
                })

              yield* bus.transaction(
                Effect.all([
                  bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/a", repositories: [] }),
                  bus.publish(ProjectEvent.Created, { projectId: ELSEWHERE, directory: "/tmp/b", repositories: [] }),
                  session(OTHER, PROJECT_ID),
                  session(FOREIGN, ELSEWHERE),
                ]),
              )

              const created = yield* automation.create({
                name: "gate",
                projectId: PROJECT_ID,
                sessionId: SESSION_ID,
                trigger: { type: "every", every: "1 hour" },
                action: { type: "code", code: "return 42", to },
              })

              const paused = yield* automation.runNow(created.id)

              assert.strictEqual(paused.status, "paused")

              return { id: created.id, sent: harness.sent, ran: harness.ran }
            }).pipe(Effect.provide(harness.layer))
          })

        const creatorLive = yield* pauseOnce([], { agent: "general" })
        assert.deepStrictEqual(
          creatorLive.sent.map((s) => s.id),
          [SESSION_ID],
        )
        assert.strictEqual(creatorLive.ran.length, 0)
        assert.include(creatorLive.sent[0]!.message, `vibest automation update ${creatorLive.id}`)

        const toSession = yield* pauseOnce([SESSION_ID], { sessionId: OTHER })
        assert.deepStrictEqual(
          toSession.sent.map((s) => s.id),
          [OTHER],
        )
        assert.include(toSession.sent[0]!.message, "only the user can change it now")

        const toForeign = yield* pauseOnce([SESSION_ID], { sessionId: FOREIGN })
        assert.deepStrictEqual(toForeign.sent, [])
      }),
  )
  it.effect(
    "a prompt goes only where its creator may send, checked at create, update and every delivery, and carries its creator",
    () =>
      Effect.gen(function* () {
        const ALLOWED = "ses_000000000003SessionAllowAA"
        const REFUSED = "ses_000000000004SessionRefuseA"
        const refused = [REFUSED]
        const harness = makeHarness({ refused })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service
          const trigger = { type: "every", every: "1 hour" } as const
          const prompt = (to: AutomationSchema.Target) => ({ type: "prompt", prompt: "go", to }) as const

          const refusedAtCreate = yield* automation
            .create({
              name: "r",
              projectId: PROJECT_ID,
              sessionId: SESSION_ID,
              trigger,
              action: prompt({ sessionId: REFUSED }),
            })
            .pipe(Effect.flip)

          assert.strictEqual(refusedAtCreate._tag, "AutomationInvalidError")
          assert.include(refusedAtCreate.message, "not linked")

          const created = yield* automation.create({
            name: "a",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger,
            action: prompt({ sessionId: ALLOWED }),
          })

          const refusedAtUpdate = yield* automation.update(created.id, { to: { sessionId: REFUSED } }).pipe(Effect.flip)
          assert.strictEqual(refusedAtUpdate._tag, "AutomationInvalidError")

          yield* automation.runNow(created.id)
          assert.deepStrictEqual(harness.sent[0], {
            id: ALLOWED,
            message: "go",
            request: `aut:${created.id}:1`,
            sender: { type: "session", sessionId: SESSION_ID },
          })

          refused.push(ALLOWED)
          const paused = yield* automation.runNow(created.id)
          assert.strictEqual(paused.status, "paused")
          assert.include(paused.lastOutput ?? "", "not linked")
          assert.strictEqual(harness.sent.length, 2)
          assert.strictEqual(harness.sent[1]!.id, SESSION_ID)
          assert.deepStrictEqual(harness.sent[1]!.sender, { type: "vibest" })
          assert.include(harness.sent[1]!.message, `vibest automation resume ${created.id}`)

          const agentByUser = yield* automation
            .create({ name: "u", projectId: PROJECT_ID, trigger, action: prompt({ agent: "general" }) })
            .pipe(Effect.flip)

          assert.strictEqual(agentByUser._tag, "AutomationInvalidError")

          yield* bus.transaction(
            Effect.andThen(
              bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/project", repositories: [] }),
              bus.publish(SessionEvent.Created, {
                sessionId: ALLOWED,
                project: PROJECT_ID,
                agent: "lead",
                name: "lead",
                directory: "/tmp/worktree",
                harness: "claude",
                runtime: "herdr",
              }),
            ),
          )

          const byUser = yield* automation.create({
            name: "u",
            projectId: PROJECT_ID,
            trigger,
            action: prompt({ sessionId: ALLOWED }),
          })

          yield* automation.runNow(byUser.id)
          assert.deepStrictEqual(harness.sent[2]!.sender, { type: "user" })
        }).pipe(Effect.provide(harness.layer))
      }),
  )
  it.effect(
    "an agent run starts in the creating session's worktree; once that session is archived the automation pauses instead of running as it, and its notice starts no session",
    () =>
      Effect.gen(function* () {
        const harness = makeHarness({ missing: [SESSION_ID] })

        yield* Effect.gen(function* () {
          const automation = yield* Automation.Service
          const bus = yield* Bus.Service

          yield* bus.transaction(
            Effect.andThen(
              bus.publish(ProjectEvent.Created, { projectId: PROJECT_ID, directory: "/tmp/project", repositories: [] }),
              bus.publish(SessionEvent.Created, {
                sessionId: SESSION_ID,
                project: PROJECT_ID,
                agent: "lead",
                name: "lead",
                directory: "/tmp/worktree",
                harness: "claude",
                runtime: "herdr",
              }),
            ),
          )

          const action = { type: "prompt", prompt: "go", to: { agent: "general" } } as const
          const trigger = { type: "every", every: "1 hour" } as const

          const bySession = yield* automation.create({
            name: "s",
            projectId: PROJECT_ID,
            sessionId: SESSION_ID,
            trigger,
            action,
          })

          yield* automation.runNow(bySession.id)
          yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: SESSION_ID }))
          const paused = yield* automation.runNow(bySession.id)

          assert.deepStrictEqual(
            harness.ran.map((run) => run.root),
            ["/tmp/worktree"],
          )
          assert.strictEqual(paused.status, "paused")
          assert.include(paused.lastOutput ?? "", "was archived")
          assert.deepStrictEqual(harness.sent, [])
        }).pipe(Effect.provide(harness.layer))
      }),
  )
})
