import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { connect } from "@vibest/client/client"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { EdgeMutual } from "@vibest/protocol/schemas"
import { Layout } from "@vibest/schema/layout"
import { SessionEvent } from "@vibest/schema/session-event"
import { authed, makeRepository } from "@vibest/testkit/fakes"
import { asCli, servedOnTestLayer } from "@vibest/testkit/rpc-helpers"
import { fakeMcpScript } from "@vibest/util/fakes/fake-mcp"
import { Effect, Exit } from "effect"

const makeFakeCounterMcp = (countFile: string) =>
  fakeMcpScript({
    prelude: `const countFile = ${JSON.stringify(countFile)}`,
    capabilities: { tools: {} },
    serverInfo: { name: "counter-mcp", version: "1.0.0" },
    tools: [
      {
        name: "check_status",
        description: "Return incremental check count",
        inputSchema: { type: "object", properties: {} },
        call: `const prev = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, "utf8")) : 0
    const calls = prev + 1
    fs.writeFileSync(countFile, String(calls), "utf8")
    return JSON.stringify({ count: calls, ready: calls >= 3 })`,
      },
    ],
  })

describe("vibestd /api/automation endpoints", () => {
  it.effect(
    "supports automation CRUD, pause/resume/remove, 0-token CodeMode gate over fake MCP, and zero automation.* event rows",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const { sql } = yield* Database.Service
        const workDir = yield* makeRepository
        const counterScript = path.join(workDir, "counter.mjs")
        const countFile = path.join(workDir, "count.txt")
        fs.writeFileSync(counterScript, makeFakeCounterMcp(countFile), "utf8")

        try {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          yield* client["server.project"]["project.open"]({ payload: { directory: workDir } })

          const ping = yield* rawClient["server.server"]["server.ping"]()
          assert.strictEqual(ping.capabilities?.automation, true)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "counter" },
            payload: {
              type: "local",
              command: [process.execPath, counterScript],
              cwd: workDir,
              protocol: "legacy",
            },
          })

          const created = yield* client["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "counter-gate",
              trigger: { type: "every", every: "5 minutes" },
              action: {
                type: "code",
                code: `
                  const res = await tools.counter.check_status({});
                  const seen = (input.state?.seen ?? 0) + 1;
                  if (!res.ready) return { state: { seen } };
                  return { state: { seen }, done: true };
                `,
              },
            },
          })

          assert.strictEqual(created.status, "active")
          assert.isTrue(created.id.startsWith("aut_"))

          const listed = yield* client["server.automation"]["automation.list"]({ headers: {}, query: {} })
          assert.strictEqual(listed.data.length, 1)

          const run1 = yield* client["server.automation"]["automation.runNow"]({ params: { automationId: created.id } })
          assert.strictEqual(run1.runCount, 1)
          assert.strictEqual(run1.status, "active")
          assert.deepStrictEqual(run1.state, { seen: 1 })

          const run2 = yield* client["server.automation"]["automation.runNow"]({ params: { automationId: created.id } })
          assert.strictEqual(run2.runCount, 2)
          assert.strictEqual(run2.status, "active")
          assert.deepStrictEqual(run2.state, { seen: 2 })

          const run3 = yield* client["server.automation"]["automation.runNow"]({ params: { automationId: created.id } })
          assert.strictEqual(run3.runCount, 3)
          assert.strictEqual(run3.status, "done")
          assert.deepStrictEqual(run3.state, { seen: 3 })

          const second = yield* client["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "lifecycle-auto",
              trigger: { type: "cron", cron: "0 9 * * 1-5", tz: "UTC" },
              action: { type: "code", code: "return null;" },
            },
          })

          const paused = yield* client["server.automation"]["automation.pause"]({ params: { automationId: second.id } })
          assert.strictEqual(paused.status, "paused")

          const resumed = yield* client["server.automation"]["automation.resume"]({
            params: { automationId: second.id },
          })

          assert.strictEqual(resumed.status, "active")

          yield* client["server.automation"]["automation.remove"]({ params: { automationId: second.id } })
          const afterRemove = yield* client["server.automation"]["automation.list"]({ headers: {}, query: {} })
          assert.strictEqual(afterRemove.data.length, 1)

          const deletedRows = yield* sql<{ id: string }>`SELECT id FROM automation WHERE id = ${second.id}`
          assert.strictEqual(deletedRows.length, 0)

          const autoEvents = yield* sql<{ type: string }>`SELECT type FROM event WHERE type LIKE 'automation.%'`
          assert.strictEqual(autoEvents.length, 0)
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "auto-binds creating sessionId from session claim headers, wakes that session by default, and pauses on runtime forbidden tool calls",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const { sql } = yield* Database.Service
        const repo = yield* makeRepository
        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)

        const claimed = yield* cli["server.session"]["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "pi",
            fresh: false,
            terminal: { id: "test/auto-creator" },
          },
        })

        const sessionClient = authed(
          rawClient,
          sessionHeaders({
            sessionId: claimed.sessionId,
            projectId: claimed.projectId,
          }),
        )

        const codeAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "wake-creator-code",
            trigger: { type: "every", every: "5 minutes" },
            action: {
              type: "code",
              code: 'return { send: { prompt: "Wake up!" } };',
            },
          },
        })

        assert.strictEqual(codeAuto.sessionId, claimed.sessionId)
        assert.strictEqual(codeAuto.projectId, claimed.projectId)

        const afterCode = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: codeAuto.id },
        })

        assert.strictEqual(afterCode.runCount, 1)
        assert.include(afterCode.lastOutput ?? "", claimed.sessionId)

        const inboxAfterCode = yield* sql<{ content: string }>`
          SELECT content FROM inbox
          WHERE recipient_session_id = ${claimed.sessionId} AND sender_type = 'session'
            AND sender_session_id = ${claimed.sessionId}
          ORDER BY id
        `

        assert.isTrue(inboxAfterCode.some((row) => row.content.includes("Wake up!")))

        const promptAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "wake-creator-prompt",
            trigger: { type: "every", every: "5 minutes" },
            action: {
              type: "prompt",
              prompt: "Direct prompt wakeup!",
            },
          },
        })

        assert.strictEqual(promptAuto.sessionId, claimed.sessionId)

        yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: promptAuto.id },
        })

        const inboxAfterPrompt = yield* sql<{ content: string }>`
          SELECT content FROM inbox
          WHERE recipient_session_id = ${claimed.sessionId} AND sender_type = 'session'
            AND sender_session_id = ${claimed.sessionId}
          ORDER BY id
        `

        assert.isTrue(inboxAfterPrompt.some((row) => row.content.includes("Direct prompt wakeup!")))

        const invalidSyntaxExit = yield* sessionClient["server.automation"]
          ["automation.create"]({
            headers: {},
            payload: {
              name: "bad-syntax",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "code", code: "const x = ;" },
            },
          })
          .pipe(Effect.exit)

        assert.isTrue(Exit.isFailure(invalidSyntaxExit))

        const forbiddenAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "forbidden-runtime-tool",
            trigger: { type: "every", every: "5 minutes" },
            action: {
              type: "code",
              code: 'try { await tools.automation.create({ name: "loop" }); } catch {} return null;',
            },
          },
        })

        const afterForbidden = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: forbiddenAuto.id },
        })

        assert.strictEqual(afterForbidden.status, "paused")
        assert.include(afterForbidden.lastOutput ?? "", "cannot be used inside an automation")

        const queryAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "vibest-api-gate",
            trigger: { type: "every", every: "5 minutes" },
            action: {
              type: "code",
              code: `
                const [listed, autos] = await Promise.all([
                  tools.vibest.session_list({ stopped: true }),
                  tools.vibest.automation_list({}),
                ]);
                const detail = await tools.vibest.session_get({ sessionId: listed.data[0].sessionId });
                console.log(JSON.stringify({ id: detail.sessionId, autos: autos.data.length }));
                return { state: { id: detail.sessionId, autos: autos.data.length } };
              `,
            },
          },
        })

        const afterQuery = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: queryAuto.id },
        })

        assert.strictEqual(afterQuery.runCount, 1, afterQuery.lastOutput ?? "no output")
        assert.strictEqual(afterQuery.lastOutcome, "fired")
        assert.include(afterQuery.lastOutput ?? "", claimed.sessionId)
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "AUTO12: only the creating session or the user pauses, resumes, updates, removes or runs an automation",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const repo = yield* makeRepository
        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)

        const creator = yield* cli["server.session"]["session.claim"]({
          headers: {},
          payload: { agent: "coordinator", harness: "pi", fresh: false, terminal: { id: "test/auto-owner" } },
        })

        const as = (sessionId: string) => authed(rawClient, sessionHeaders({ sessionId, projectId: creator.projectId }))

        const other = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "another session" },
        })

        const created = yield* as(creator.sessionId)["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "owned",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "prompt", prompt: "tick" },
          },
        })

        const params = { params: { automationId: created.id } }
        const automation = as(other.sessionId)["server.automation"]

        for (const call of [
          automation["automation.pause"](params),
          automation["automation.resume"](params),
          automation["automation.update"]({ ...params, payload: { prompt: "x" } }),
          automation["automation.remove"](params),
          automation["automation.runNow"](params),
        ]) {
          const exit = yield* Effect.exit(call)
          assert.isTrue(
            Exit.isFailure(exit) &&
              String(exit.cause).includes(`only the session that created it (${creator.sessionId})`),
            String(exit),
          )
        }

        assert.strictEqual((yield* cli["server.automation"]["automation.pause"](params)).status, "paused")
        assert.strictEqual(
          (yield* as(creator.sessionId)["server.automation"]["automation.resume"](params)).status,
          "active",
        )
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "AUTO13: a session's automation sends as it under its send rules: a target in another project is refused at create and update, an unlinked target at delivery, and the creator is told",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const { sql } = yield* Database.Service
        const repo = yield* makeRepository
        const elsewhere = yield* makeRepository
        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)
        const otherCli = yield* asCli(rawClient, elsewhere)

        const claim = (client: typeof cli, id: string) =>
          client["server.session"]["session.claim"]({
            headers: {},
            payload: { agent: "coordinator", harness: "pi", fresh: false, terminal: { id } },
          })

        const creator = yield* claim(cli, "test/auto13-creator")
        const foreign = yield* claim(otherCli, "test/auto13-foreign")
        const as = (sessionId: string) => authed(rawClient, sessionHeaders({ sessionId, projectId: creator.projectId }))

        const child = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "a linked session" },
        })

        const automation = as(creator.sessionId)["server.automation"]

        const create = (to: string) =>
          automation["automation.create"]({
            headers: {},
            payload: {
              name: "to-" + to,
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "prompt", prompt: "from the creator", to: { sessionId: to } },
            },
          })

        const crossProject = yield* Effect.flip(create(foreign.sessionId))
        assert.strictEqual(crossProject._tag, "AutomationInvalidError")
        assert.include(crossProject.message, `${foreign.sessionId} belongs to another project`)

        const created = yield* create(child.sessionId)
        const params = { params: { automationId: created.id } }

        const retargeted = yield* Effect.flip(
          automation["automation.update"]({ ...params, payload: { to: { sessionId: foreign.sessionId } } }),
        )

        assert.strictEqual(retargeted._tag, "AutomationInvalidError")

        const fired = yield* automation["automation.runNow"](params)
        assert.strictEqual(fired.lastOutcome, "fired")

        const delivered = yield* sql<{ senderType: string; senderSessionId: string | null }>`
          SELECT sender_type AS "senderType", sender_session_id AS "senderSessionId" FROM inbox
          WHERE recipient_session_id = ${child.sessionId} AND content LIKE '%from the creator%'
        `

        assert.deepStrictEqual(delivered, [{ senderType: "session", senderSessionId: creator.sessionId }])

        yield* cli["server.session"]["session.unlink"]({
          headers: {},
          payload: {
            spec: EdgeMutual.make({ sessions: [{ sessionId: creator.sessionId }, { sessionId: child.sessionId }] }),
          },
        })

        const paused = yield* automation["automation.runNow"](params)
        assert.strictEqual(paused.status, "paused")
        assert.include(paused.lastOutput ?? "", "is not linked from this session")

        const told = yield* sql<{ content: string }>`
          SELECT content FROM inbox
          WHERE recipient_session_id = ${creator.sessionId} AND sender_type = 'vibest' AND content LIKE ${`%${created.id}%`}
        `

        assert.strictEqual(told.length, 1)
        assert.include(told[0]!.content, `vibest automation resume ${created.id}`)
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "AUTO12: a session changes or runs only the automations it created; one the user created, or whose creator is archived, only the user changes, and an archived creator's automation pauses instead of sending as it",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const bus = yield* Bus.Service
        const { sql } = yield* Database.Service
        const repo = yield* makeRepository
        const elsewhere = yield* makeRepository
        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)
        const otherCli = yield* asCli(rawClient, elsewhere)

        const claim = (client: typeof cli, id: string) =>
          client["server.session"]["session.claim"]({
            headers: {},
            payload: { agent: "coordinator", harness: "pi", fresh: false, terminal: { id } },
          })

        const creator = yield* claim(cli, "test/auto12-creator")
        const foreign = yield* claim(otherCli, "test/auto12-foreign")
        const as = (sessionId: string) => authed(rawClient, sessionHeaders({ sessionId, projectId: creator.projectId }))

        const intruder = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "another session" },
        })

        const target = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "the target" },
        })

        const trigger = { type: "every", every: "5 minutes" } as const

        const refused = (call: Effect.Effect<unknown, unknown>, says: string) =>
          Effect.gen(function* () {
            const exit = yield* Effect.exit(call)

            assert.isTrue(Exit.isFailure(exit) && String(exit.cause).includes(says), String(exit))
          })

        const byUser = yield* cli["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "users",
            trigger,
            action: { type: "prompt", prompt: "from the user", to: { sessionId: target.sessionId } },
          },
        })

        const byUserCode = yield* cli["server.automation"]["automation.create"]({
          headers: {},
          payload: { name: "users-code", trigger, action: { type: "code", code: "return null" } },
        })

        const automation = as(intruder.sessionId)["server.automation"]
        const userOnly = "the user created this automation; only the user changes it"

        yield* refused(
          automation["automation.update"]({
            params: { automationId: byUser.id },
            payload: { to: { sessionId: foreign.sessionId }, prompt: "not from the user" },
          }),
          userOnly,
        )
        yield* refused(automation["automation.runNow"]({ params: { automationId: byUser.id } }), userOnly)
        yield* refused(
          automation["automation.update"]({
            params: { automationId: byUserCode.id },
            payload: { code: "return { send: { prompt: 'x' } }" },
          }),
          userOnly,
        )

        const owned = yield* as(creator.sessionId)["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "owned",
            trigger,
            action: { type: "prompt", prompt: "from the creator", to: { sessionId: target.sessionId } },
          },
        })

        const params = { params: { automationId: owned.id } }

        const updated = yield* as(creator.sessionId)["server.automation"]["automation.update"]({
          ...params,
          payload: { prompt: "from the creator, updated" },
        })

        assert.strictEqual(updated.action.type === "prompt" && updated.action.prompt, "from the creator, updated")

        yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: creator.sessionId }))

        yield* refused(
          automation["automation.update"]({ ...params, payload: { prompt: "as the archived creator" } }),
          `only the session that created it (${creator.sessionId})`,
        )

        const paused = yield* cli["server.automation"]["automation.runNow"](params)

        assert.strictEqual(paused.status, "paused")
        assert.include(paused.lastOutput ?? "", "was archived")

        const sent = yield* sql<{ n: number }>`
          SELECT count(*) AS n FROM inbox
          WHERE recipient_session_id = ${target.sessionId} AND sender_type = 'session'
            AND content LIKE '%from the creator%'
        `

        assert.strictEqual(sent[0]!.n, 0)
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
})
