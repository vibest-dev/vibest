import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { authed, writeCodeFile } from "@vibest/cli/fakes/fakes"
import { asCli, servedOnTestLayer } from "@vibest/cli/fakes/rpc-helpers"
import { connect } from "@vibest/client/client"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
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

          const { projectId } = yield* client["server.project"]["project.add"]({ payload: { directory: workDir } })

          yield* writeCodeFile(
            projectId,
            undefined,
            "gate.js",
            `
              const res = await tools.counter.check_status({});
              const seen = (input.state?.seen ?? 0) + 1;
              if (!res.ready) return { state: { seen } };
              return { state: { seen }, done: true };
            `,
          )
          yield* writeCodeFile(projectId, undefined, "noop.js", "return null;")

          const ping = yield* rawClient["server.server"]["server.ping"]()
          assert.strictEqual(ping.capabilities?.automation, true)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "counter" },
            payload: {
              type: "local",
              command: [process.execPath, counterScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          const created = yield* client["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "counter-gate",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "code", codeFile: "gate.js" },
            },
          })

          assert.strictEqual(created.status, "active")
          assert.include(created.action.type === "code" ? created.action.code : "", "check_status")

          const missing = yield* Effect.flip(
            client["server.automation"]["automation.create"]({
              headers: {},
              payload: {
                name: "missing",
                trigger: { type: "every", every: "5 minutes" },
                action: { type: "code", codeFile: "absent.js" },
              },
            }),
          )

          const folder = layout.codemodeFolder(projectId)
          assert.strictEqual(missing._tag, "CodeFileNotFound")
          assert.include(missing.message, folder)

          const pathRefused = yield* Effect.exit(
            client["server.automation"]["automation.create"]({
              headers: {},
              payload: {
                name: "escape",
                trigger: { type: "every", every: "5 minutes" },
                action: { type: "code", codeFile: "../gate.js" },
              },
            }),
          )

          assert.isTrue(Exit.isFailure(pathRefused))
          assert.isTrue(created.automationId.startsWith("aut_"))

          const listed = yield* client["server.automation"]["automation.list"]({ headers: {}, query: {} })
          assert.strictEqual(listed.data.length, 1)

          const run1 = yield* client["server.automation"]["automation.runNow"]({
            params: { automationId: created.automationId },
          })

          assert.strictEqual(run1.runCount, 1)
          assert.strictEqual(run1.status, "active")
          assert.deepStrictEqual(run1.state, { seen: 1 })

          const run2 = yield* client["server.automation"]["automation.runNow"]({
            params: { automationId: created.automationId },
          })

          assert.strictEqual(run2.runCount, 2)
          assert.strictEqual(run2.status, "active")
          assert.deepStrictEqual(run2.state, { seen: 2 })

          const run3 = yield* client["server.automation"]["automation.runNow"]({
            params: { automationId: created.automationId },
          })

          assert.strictEqual(run3.runCount, 3)
          assert.strictEqual(run3.status, "done")
          assert.deepStrictEqual(run3.state, { seen: 3 })

          const second = yield* client["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "lifecycle-auto",
              trigger: { type: "cron", cron: "0 9 * * 1-5", timeZone: "UTC" },
              action: { type: "code", codeFile: "noop.js" },
            },
          })

          const paused = yield* client["server.automation"]["automation.pause"]({
            params: { automationId: second.automationId },
          })

          assert.strictEqual(paused.status, "paused")

          const resumed = yield* client["server.automation"]["automation.resume"]({
            params: { automationId: second.automationId },
          })

          assert.strictEqual(resumed.status, "active")

          yield* client["server.automation"]["automation.remove"]({ params: { automationId: second.automationId } })
          const afterRemove = yield* client["server.automation"]["automation.list"]({ headers: {}, query: {} })
          assert.strictEqual(afterRemove.data.length, 1)

          const deletedRows = yield* sql<{ id: string }>`SELECT id FROM automation WHERE id = ${second.automationId}`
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

        const write = (name: string, code: string) => writeCodeFile(claimed.projectId, claimed.sessionId, name, code)
        yield* write("wake.js", 'return { send: { prompt: "Wake up!" } };')
        yield* write("bad.js", "const x = ;")
        yield* write("forbidden.js", 'try { await tools.automation.create({ name: "loop" }); } catch {} return null;')
        yield* write(
          "query.js",
          `
            const [listed, autos] = await Promise.all([
              tools.vibest.session_list({ stopped: true }),
              tools.vibest.automation_list({}),
            ]);
            const detail = await tools.vibest.session_get({ sessionId: listed.data[0].sessionId });
            console.log(JSON.stringify({ id: detail.session.sessionId, autos: autos.data.length }));
            return { state: { id: detail.session.sessionId, autos: autos.data.length } };
          `,
        )

        const codeAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "wake-creator-code",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", codeFile: "wake.js" },
          },
        })

        assert.deepStrictEqual(codeAuto.actor, {
          type: "session",
          environmentId: (yield* Identity.Service).id,
          sessionId: claimed.sessionId,
        })
        assert.strictEqual(codeAuto.projectId, claimed.projectId)

        const afterCode = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: codeAuto.automationId },
        })

        assert.strictEqual(afterCode.runCount, 1)
        assert.include(afterCode.lastOutput ?? "", claimed.sessionId)

        const inboxAfterCode = yield* sql<{ content: string }>`
          SELECT text AS content FROM inbox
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

        assert.deepStrictEqual(promptAuto.actor, {
          type: "session",
          environmentId: (yield* Identity.Service).id,
          sessionId: claimed.sessionId,
        })

        yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: promptAuto.automationId },
        })

        const inboxAfterPrompt = yield* sql<{ content: string }>`
          SELECT text AS content FROM inbox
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
              action: { type: "code", codeFile: "bad.js" },
            },
          })
          .pipe(Effect.exit)

        assert.isTrue(Exit.isFailure(invalidSyntaxExit))

        const forbiddenAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "forbidden-runtime-tool",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", codeFile: "forbidden.js" },
          },
        })

        const afterForbidden = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: forbiddenAuto.automationId },
        })

        assert.strictEqual(afterForbidden.status, "paused")
        assert.include(afterForbidden.lastOutput ?? "", "cannot be used inside an automation")

        const queryAuto = yield* sessionClient["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "vibest-api-gate",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", codeFile: "query.js" },
          },
        })

        const afterQuery = yield* sessionClient["server.automation"]["automation.runNow"]({
          params: { automationId: queryAuto.automationId },
        })

        assert.strictEqual(afterQuery.runCount, 1, afterQuery.lastOutput ?? "no output")
        assert.strictEqual(afterQuery.lastOutcome, "fired")
        assert.include(afterQuery.lastOutput ?? "", claimed.sessionId)
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "AUTO12: any session of the automation's project and the user change, run and remove it; a session of another project is refused",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const repo = yield* makeRepository
        const elsewhere = yield* makeRepository
        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)
        const otherCli = yield* asCli(rawClient, elsewhere)

        const claim = (client: typeof cli, id: string) =>
          client["server.session"]["session.claim"]({
            headers: {},
            payload: { agent: "coordinator", harness: "pi", terminal: { id } },
          })

        const creator = yield* claim(cli, "test/auto12-creator")
        const foreign = yield* claim(otherCli, "test/auto12-foreign")

        const as = (sessionId: string, projectId = creator.projectId) =>
          authed(rawClient, sessionHeaders({ sessionId, projectId }))

        const second = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "another session" },
        })

        const trigger = { type: "every", every: "5 minutes" } as const

        const bySession = yield* as(creator.sessionId)["server.automation"]["automation.create"]({
          headers: {},
          payload: { name: "by-session", trigger, action: { type: "prompt", prompt: "tick" } },
        })

        const byUser = yield* cli["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "by-user",
            trigger,
            action: { type: "prompt", prompt: "tock" },
            target: { type: "send", sessionId: Session.Selector.make(creator.sessionId) },
          },
        })

        const outsider = as(foreign.sessionId, foreign.projectId)["server.automation"]
        const automation = as(second.sessionId)["server.automation"]

        for (const id of [bySession.automationId, byUser.automationId]) {
          const params = { params: { automationId: id } }

          for (const call of [
            outsider["automation.pause"](params),
            outsider["automation.update"]({ ...params, payload: { prompt: "x" } }),
            outsider["automation.runNow"](params),
            outsider["automation.remove"](params),
          ]) {
            const exit = yield* Effect.exit(call)

            assert.isTrue(
              Exit.isFailure(exit) && String(exit.cause).includes(`belongs to project ${creator.projectId}`),
              String(exit),
            )
          }

          assert.strictEqual(
            (yield* automation["automation.update"]({ ...params, payload: { prompt: "changed" } })).action.type,
            "prompt",
          )
          assert.strictEqual((yield* automation["automation.pause"](params)).status, "paused")
          assert.strictEqual((yield* automation["automation.resume"](params)).status, "active")
          assert.strictEqual((yield* automation["automation.runNow"](params)).lastOutcome, "fired")
          yield* automation["automation.remove"](params)
        }

        assert.strictEqual(
          (yield* cli["server.automation"]["automation.list"]({ headers: {}, query: {} })).data.length,
          0,
        )
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "AUTO13: an automation sends only to a session of its own project, checked at create, update and delivery, and the receiver sees its creator, also once that creator is archived",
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
            payload: { agent: "coordinator", harness: "pi", terminal: { id } },
          })

        const creator = yield* claim(cli, "test/auto13-creator")
        const foreign = yield* claim(otherCli, "test/auto13-foreign")
        const as = (sessionId: string) => authed(rawClient, sessionHeaders({ sessionId, projectId: creator.projectId }))

        const target = yield* as(creator.sessionId)["server.session"]["session.run"]({
          payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "the target" },
        })

        const automation = as(creator.sessionId)["server.automation"]

        const crossProject = yield* Effect.flip(
          automation["automation.create"]({
            headers: {},
            payload: {
              name: "cross",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "prompt", prompt: "from the creator" },
              target: { type: "send", sessionId: Session.Selector.make(foreign.sessionId) },
            },
          }),
        )

        assert.strictEqual(crossProject._tag, "InvalidAutomation")
        assert.include(crossProject.message, `${foreign.sessionId} belongs to another project`)

        const created = yield* automation["automation.create"]({
          headers: {},
          payload: {
            name: "same",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "prompt", prompt: "from the creator" },
            target: { type: "send", sessionId: Session.Selector.make(target.sessionId) },
          },
        })

        const params = { params: { automationId: created.automationId } }

        const retargeted = yield* Effect.flip(
          automation["automation.update"]({
            ...params,
            payload: { target: { type: "send", sessionId: Session.Selector.make(foreign.sessionId) } },
          }),
        )

        assert.strictEqual(retargeted._tag, "InvalidAutomation")

        const senders = () =>
          sql<{ senderType: string; senderSessionId: string | null }>`
            SELECT sender_type AS "senderType", sender_session_id AS "senderSessionId" FROM inbox
            WHERE recipient_session_id = ${target.sessionId} AND text LIKE '%from the creator%'
          `

        assert.strictEqual((yield* automation["automation.runNow"](params)).lastOutcome, "fired")
        assert.deepStrictEqual(yield* senders(), [{ senderType: "session", senderSessionId: creator.sessionId }])

        yield* sql`UPDATE automation SET target = json_set(target, '$.sessionId', ${foreign.sessionId}) WHERE id = ${created.automationId}`

        const paused = yield* automation["automation.runNow"](params)

        assert.strictEqual(paused.status, "paused")
        assert.include(paused.lastOutput ?? "", "belongs to another project")

        const told = yield* sql<{ content: string }>`
          SELECT text AS content FROM inbox
          WHERE recipient_session_id = ${creator.sessionId} AND sender_type = 'vibest' AND text LIKE ${`%${created.automationId}%`}
        `

        assert.strictEqual(told.length, 1)

        const foreignInbox = yield* sql<{ n: number }>`
          SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ${foreign.sessionId}
        `

        assert.strictEqual(foreignInbox[0]!.n, 0)

        yield* automation["automation.update"]({
          ...params,
          payload: { target: { type: "send", sessionId: Session.Selector.make(target.sessionId) } },
        })
        yield* automation["automation.resume"](params)
        yield* bus.transaction(bus.publish(SessionEvent.Archived, { sessionId: creator.sessionId }))

        assert.strictEqual((yield* cli["server.automation"]["automation.runNow"](params)).lastOutcome, "fired")
        assert.deepStrictEqual(yield* senders(), [
          { senderType: "session", senderSessionId: creator.sessionId },
          { senderType: "session", senderSessionId: creator.sessionId },
        ])
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
})
