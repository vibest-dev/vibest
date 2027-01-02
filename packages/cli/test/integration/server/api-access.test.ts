import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asClaimedEntry, asCli, asEntry, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { latestSend } from "@vibest/cli/fakes/sessions-helpers"
import { cliHeaders, protocolHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { projectOf } from "@vibest/core/fakes/directory"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { ACCESS, REMOTE_CALLS, STABLE_CALLS } from "@vibest/protocol/access"
import { VibestApi } from "@vibest/protocol/api"
import { RemoteCallsMiddleware } from "@vibest/protocol/middleware"
import { GENERATION, peerHeaders, sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { GENERATION_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { Credential, Generate, Integration } from "@vibest/schema/provider"
import { EdgeMutual } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import { Cause, Effect, Exit, Option, Schema, Stream } from "effect"

const attempt = { integrationId: Integration.ID.make("x"), attemptId: Integration.AttemptID.make("con_a") }

const decisionRequest = Schema.decodeUnknownSync(Generate.DecisionRequest)({
  model: { providerID: "p", id: "m" },
  input: [{ type: "text", text: "t" }],
  questions: [{ type: "predicate", name: "q", instructions: "i" }],
})

describe("vibest.sock access and endpoint coverage", () => {
  test(
    "a session acts only on its own project: project.list shows it alone; another project's archive, and log and restart of a session there, are refused",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const raw = yield* client
      const repoA = yield* makeRepository
      const repoB = yield* makeRepository
      const a = yield* asEntry(raw, repoA)
      yield* asEntry(raw, repoB)
      const projectA = yield* projectOf(repoA)
      const projectB = yield* projectOf(repoB)
      const inB = (yield* sessionStore.lastOpenedRoot(projectB))!.id

      const listed = yield* a["server.project"]["project.list"]({ query: {} })
      assert.deepStrictEqual(
        listed.data.map((p) => p.projectId),
        [projectA],
      )

      const tags = yield* Effect.all([
        Effect.exit(a["server.project"]["project.archive"]({ params: { projectId: projectB }, payload: {} })).pipe(
          Effect.map(failureTag),
        ),
        Effect.exit(a["server.session"]["experimental.session.log"]({ params: { sessionId: inB }, query: {} })).pipe(
          Effect.map(failureTag),
        ),
        Effect.exit(a["server.agent"]["experimental.agent.restart"]({ payload: { sessionIds: [inB] } })).pipe(
          Effect.map(failureTag),
        ),
      ])

      assert.deepStrictEqual(tags, ["Forbidden", "Forbidden", "Forbidden"])
    }),
  )

  test(
    "every protected method: no protocol, a session, a session naming another project and a remote outside its calls are refused; notifications need protocol only",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository

      const a = yield* asClaimedEntry(repo, "p1")

      const ran = yield* a["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)
      const environmentId = (yield* Identity.Service).id
      const remoteId = Environment.Id.make(newUuid())
      const ref = { environmentId, sessionId: id }

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )

      type Client = Effect.Success<typeof client>

      const protectedCalls = (
        c: Client,
      ): ReadonlyArray<readonly [string, Effect.Effect<unknown, { readonly _tag: string }>]> => [
        [
          "session.run",
          c["server.session"]["session.run"]({
            payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "more" },
          }),
        ],
        [
          "session.launch",
          c["server.session"]["session.launch"]({
            headers: {},
            payload: { agent: "coordinator", callerEnv: {}, focus: false },
          }),
        ],
        ["project.add", c["server.project"]["project.add"]({ payload: { directory: "/x" } })],
        ["project.locate", c["server.project"]["project.locate"]({ query: { directory: "/x" } })],
        ["project.move", c["server.project"]["project.move"]({ payload: { from: "/x", to: "/y" } })],
        ["project.archive", c["server.project"]["project.archive"]({ params: { projectId: "prj_x" }, payload: {} })],
        ["project.list", c["server.project"]["project.list"]({ query: {} })],
        ["project.suggestion.list", c["server.project"]["project.suggestion.list"]()],
        ["session.attach", c["server.session"]["session.attach"]({ headers: {}, payload: { callerEnv: {} } })],
        ["session.list", c["server.session"]["session.list"]({ headers: {}, query: { stopped: true } })],
        [
          "session.link",
          c["server.session"]["session.link"]({
            headers: {},
            payload: { spec: EdgeMutual.make({ sessions: [ref, ref] }) },
          }),
        ],
        [
          "session.unlink",
          c["server.session"]["session.unlink"]({
            headers: {},
            payload: { spec: EdgeMutual.make({ sessions: [ref, ref] }) },
          }),
        ],
        ["session.get", c["server.session"]["session.get"]({ params: { sessionId: id } })],
        ["session.status", c["server.session"]["session.status"]({ headers: {} })],
        ["inbox.subscribe", c["server.inbox"]["inbox.subscribe"]({}).pipe(Effect.flatMap(Stream.runDrain))],
        ["inbox.take", c["server.inbox"]["inbox.take"]({ payload: {} })],
        ["inbox.wait", c["server.inbox"]["inbox.wait"]({})],
        ["event.subscribe", c["server.event"]["event.subscribe"]({ query: {} }).pipe(Effect.flatMap(Stream.runDrain))],
        [
          "experimental.session.log",
          c["server.session"]["experimental.session.log"]({ params: { sessionId: id }, query: {} }),
        ],
        [
          "session.claim",
          c["server.session"]["session.claim"]({
            headers: {},
            payload: { agent: "coordinator", harness: "pi", terminal: { id: "test/p1" } },
          }),
        ],
        [
          "project.create",
          c["server.project"]["project.create"]({ payload: { directory: "/x", repositories: ["/y"] } }),
        ],
        ["project.current", c["server.project"]["project.current"]({ headers: {} })],
        ["project.search", c["server.project"]["project.search"]({ headers: {}, query: { query: "x" } })],
        [
          "session.send",
          c["server.session"]["session.send"]({ headers: {}, params: { sessionId: id }, payload: { text: "x" } }),
        ],
        ["session.interrupt", c["server.session"]["session.interrupt"]({ params: { sessionId: id } })],
        ["session.stop", c["server.session"]["session.stop"]({ params: { sessionId: id } })],
        ["session.markSeen", c["server.session"]["session.markSeen"]({ params: { sessionId: id } })],
        ["session.handoff", c["server.session"]["session.handoff"]({ params: { sessionId: id }, payload: {} })],
        ["session.read", c["server.session"]["session.read"]({ params: { sessionId: id }, query: {} })],
        ["session.archive", c["server.session"]["session.archive"]({ params: { sessionId: id }, payload: {} })],
        ["server.stop", c["server.server"]["server.stop"]({ payload: { instance: "x" } })],
        [
          "server.upgrade",
          c["server.server"]["server.upgrade"]({ payload: { version: "0.0.0", restartAgents: false } }),
        ],
        ["debug.heapDump", c["server.debug"]["debug.heapDump"]({ payload: {} })],
        ["fs.read", c["server.fs"]["fs.read"]({ query: { path: "notes.md" } })],
        [
          "experimental.session.message.list",
          c["server.session"]["experimental.session.message.list"]({ params: { sessionId: id }, query: {} }),
        ],
        [
          "experimental.session.message.get",
          c["server.session"]["experimental.session.message.get"]({
            params: { sessionId: id, messageId: "m1" },
            query: {},
          }),
        ],
        [
          "experimental.session.inbox.list",
          c["server.session"]["experimental.session.inbox.list"]({ params: { sessionId: id } }),
        ],
        [
          "experimental.session.inbox.update",
          c["server.session"]["experimental.session.inbox.update"]({
            params: { sessionId: id, inboxId: 1 },
            payload: { delivery: "steer" },
          }),
        ],
        [
          "experimental.session.inbox.cancel",
          c["server.session"]["experimental.session.inbox.cancel"]({ params: { sessionId: id, inboxId: 1 } }),
        ],
        [
          "experimental.session.permission.list",
          c["server.session"]["experimental.session.permission.list"]({ params: { sessionId: id } }),
        ],
        [
          "experimental.session.permission.reply",
          c["server.session"]["experimental.session.permission.reply"]({
            params: { sessionId: id, requestId: "req_1" },
            payload: { decision: "once" },
          }),
        ],
        [
          "experimental.session.form.list",
          c["server.session"]["experimental.session.form.list"]({ params: { sessionId: id } }),
        ],
        [
          "experimental.session.form.reply",
          c["server.session"]["experimental.session.form.reply"]({
            params: { sessionId: id, formId: "req_1" },
            payload: { answer: { q0: "Yes" } },
          }),
        ],
        [
          "experimental.session.form.cancel",
          c["server.session"]["experimental.session.form.cancel"]({
            params: { sessionId: id, formId: "req_1" },
            query: {},
          }),
        ],
        [
          "experimental.session.message.resend",
          c["server.session"]["experimental.session.message.resend"]({
            params: { sessionId: id, messageId: "a:0" },
            payload: { text: "other words" },
          }),
        ],
        [
          "experimental.session.switchModel",
          c["server.session"]["experimental.session.switchModel"]({
            params: { sessionId: id },
            payload: { model: { providerId: null, id: "opus" } },
          }),
        ],
        [
          "experimental.session.command",
          c["server.session"]["experimental.session.command"]({
            params: { sessionId: id },
            payload: { name: "compact", text: "" },
          }),
        ],
        [
          "experimental.session.contextUsage",
          c["server.session"]["experimental.session.contextUsage"]({ params: { sessionId: id } }),
        ],
        ["experimental.command.list", c["server.command"]["experimental.command.list"]({ query: { sessionId: id } })],
        ["fs.find", c["server.fs"]["fs.find"]({ query: {} })],
        ["fs.directory.list", c["server.fs"]["fs.directory.list"]({ query: {} })],
        ["vcs.get", c["server.vcs"]["vcs.get"]({ query: {} })],
        ["vcs.base", c["server.vcs"]["vcs.base"]({ query: {} })],
        ["vcs.status", c["server.vcs"]["vcs.status"]({ query: {} })],
        ["vcs.diff", c["server.vcs"]["vcs.diff"]({ query: { mode: "branch" } })],
        ["web.open", c["server.web"]["web.open"]({ payload: { next: "/" } })],
        ["hook.ready", c["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: {} })],
        ["experimental.agent.outdated", c["server.agent"]["experimental.agent.outdated"]({ query: {} })],
        [
          "experimental.agent.restart",
          c["server.agent"]["experimental.agent.restart"]({ payload: { sessionIds: [id] } }),
        ],
        ["hook.guard", c["server.hook"]["hook.guard"]({ params: { harness: "pi" }, payload: "{}" })],
        ["hook.state", c["server.hook"]["hook.state"]({ params: { harness: "pi" }, payload: { usage: null } })],
        [
          "hook.live",
          c["server.hook"]["hook.live"]({
            params: { harness: "pi" },
            payload: { parts: [{ type: "text", text: "x" }] },
          }),
        ],
        ["hook.request", c["server.hook"]["hook.request"]({ params: { harness: "pi" }, payload: "{}" })],
        [
          "remote.hello",
          c["server.remote"]["remote.hello"]({
            payload: { environmentId: remoteId, name: "x", callsMe: Environment.Name.make("y") },
          }),
        ],
        [
          "environment.add",
          c["server.environment"]["environment.add"]({
            payload: { name: Environment.Name.make("m"), target: { type: "ssh", destination: "h" } },
          }),
        ],
        ["environment.invite", c["server.environment"]["environment.invite"]()],
        ["environment.revoke", c["server.environment"]["environment.revoke"]({ params: { environmentId: remoteId } })],
        ["device.list", c["server.device"]["device.list"]()],
        [
          "device.add",
          c["server.device"]["device.add"]({
            payload: { publicKey: "00".repeat(32), name: "iPad" },
          }),
        ],
        ["device.remove", c["server.device"]["device.remove"]({ params: { deviceId: remoteId } })],
        [
          "device.push.set",
          c["server.device"]["device.push.set"]({
            params: { deviceId: remoteId },
            payload: { type: "apns", token: "a3f9", publicKey: "mK2v" },
          }),
        ],
        ["device.push.remove", c["server.device"]["device.push.remove"]({ params: { deviceId: remoteId } })],
        ["experimental.environment.load", c["server.environment"]["experimental.environment.load"]({})],
        ["environment.list", c["server.environment"]["environment.list"]({})],
        [
          "environment.connect",
          c["server.environment"]["environment.connect"]({ params: { environmentId: remoteId } }),
        ],
        [
          "environment.upgrade",
          c["server.environment"]["environment.upgrade"]({
            params: { environmentId: remoteId },
            payload: { restartAgents: false },
          }),
        ],
        ["environment.remove", c["server.environment"]["environment.remove"]({ params: { environmentId: remoteId } })],
        [
          "remote.run",
          c["server.remote"]["remote.run"]({
            payload: {
              agent: "general",
              title: "x",
              start: { repository: "r", commit: "abc1234" },
              prompt: "x",
              requestId: id,
            },
          }),
        ],
        ["remote.outbox", c["server.remote"]["remote.outbox"]({}).pipe(Effect.flatMap(Stream.runDrain))],
        ["remote.ack", c["server.remote"]["remote.ack"]({ payload: { itemIds: [] } })],
        ["remote.link", c["server.remote"]["remote.link"]({ payload: { edges: [] } })],
        ["remote.unlink", c["server.remote"]["remote.unlink"]({ payload: { edges: [] } })],
        [
          "project.clone",
          c["server.project"]
            ["project.clone"]({ payload: { url: "git://x/y.git" } })
            .pipe(Effect.flatMap(Stream.runDrain)),
        ],
        ["mcp.list", c["server.mcp"]["mcp.list"]()],
        [
          "mcp.add",
          c["server.mcp"]["mcp.add"]({
            params: { server: "demo" },
            payload: { type: "local", command: ["echo"] },
          }),
        ],
        ["mcp.remove", c["server.mcp"]["mcp.remove"]({ params: { server: "demo" } })],
        ["mcp.connect", c["server.mcp"]["mcp.connect"]({ params: { server: "demo" } })],
        ["mcp.disconnect", c["server.mcp"]["mcp.disconnect"]({ params: { server: "demo" } })],
        ["mcp.tools", c["server.mcp"]["mcp.tools"]({ query: {} })],
        ["mcp.search", c["server.mcp"]["mcp.search"]({ query: { query: "x" } })],
        ["mcp.describe", c["server.mcp"]["mcp.describe"]({ params: { server: "demo", tool: "t" } })],
        ["mcp.call", c["server.mcp"]["mcp.call"]({ params: { server: "demo", tool: "t" }, payload: {} })],
        ["experimental.mcp.events", c["server.mcp"]["experimental.mcp.events"]({ params: { server: "demo" } })],
        ["experimental.mcp.skills", c["server.mcp"]["experimental.mcp.skills"]({ params: { server: "demo" } })],
        [
          "experimental.mcp.read",
          c["server.mcp"]["experimental.mcp.read"]({ params: { server: "demo" }, payload: { uri: "skill://a" } }),
        ],
        [
          "experimental.codemode.execute",
          c["server.codemode"]["experimental.codemode.execute"]({ headers: {}, payload: { code: "return 1;" } }),
        ],
        [
          "experimental.codemode.declarations",
          c["server.codemode"]["experimental.codemode.declarations"]({ query: {} }),
        ],
        [
          "automation.create",
          c["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "a",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "code", codeFile: "a.js" },
            },
          }),
        ],
        ["automation.list", c["server.automation"]["automation.list"]({ headers: {}, query: {} })],
        ["automation.get", c["server.automation"]["automation.get"]({ params: { automationId: "a" } })],
        ["automation.pause", c["server.automation"]["automation.pause"]({ params: { automationId: "a" } })],
        ["automation.resume", c["server.automation"]["automation.resume"]({ params: { automationId: "a" } })],
        [
          "automation.update",
          c["server.automation"]["automation.update"]({ params: { automationId: "a" }, payload: { codeFile: "a.js" } }),
        ],
        ["automation.remove", c["server.automation"]["automation.remove"]({ params: { automationId: "a" } })],
        ["automation.runNow", c["server.automation"]["automation.runNow"]({ params: { automationId: "a" } })],
        [
          "experimental.workflow.run",
          c["server.workflow"]["experimental.workflow.run"]({ payload: { codeFile: "a.js" } }),
        ],
        ["experimental.workflow.list", c["server.workflow"]["experimental.workflow.list"]({ query: {} })],
        [
          "experimental.workflow.get",
          c["server.workflow"]["experimental.workflow.get"]({ params: { workflowRunId: "wfr_1" } }),
        ],
        [
          "experimental.workflow.stop",
          c["server.workflow"]["experimental.workflow.stop"]({ params: { workflowRunId: "wfr_1" } }),
        ],
        [
          "experimental.workflow.submit",
          c["server.workflow"]["experimental.workflow.submit"]({ payload: { output: "x" } }),
        ],
        ["issue.create", c["server.issue"]["issue.create"]({ headers: {}, payload: { title: "t" } })],
        ["issue.update", c["server.issue"]["issue.update"]({ headers: {}, params: { issueId: "1" }, payload: {} })],
        ["issue.list", c["server.issue"]["issue.list"]({ headers: {}, query: {} })],
        ["issue.get", c["server.issue"]["issue.get"]({ headers: {}, params: { issueId: "1" } })],
        ["attention.open", c["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "s" } })],
        [
          "experimental.attention.ui",
          c["server.attention"]["experimental.attention.ui"]({ headers: {}, params: { attentionId: "att_1" } }),
        ],
        ["attention.resolve", c["server.attention"]["attention.resolve"]({ headers: {}, payload: { all: true } })],
        ["attention.list", c["server.attention"]["attention.list"]({ headers: {}, query: {} })],
        [
          "experimental.harness.setup",
          c["server.harness"]["experimental.harness.setup"]({ params: { harness: "agy" } }),
        ],
        [
          "experimental.harness.install",
          c["server.harness"]["experimental.harness.install"]({
            params: { harness: "agy" },
            payload: { reviewed: null },
          }),
        ],
        ["integration.list", c["server.integration"]["integration.list"]({})],
        [
          "integration.connectKey",
          c["server.integration"]["integration.connectKey"]({
            params: { integrationId: Integration.ID.make("x") },
            payload: { key: "k" },
          }),
        ],
        [
          "integration.connectOAuth",
          c["server.integration"]["integration.connectOAuth"]({ params: { integrationId: Integration.ID.make("x") } }),
        ],
        ["integration.oauthStatus", c["server.integration"]["integration.oauthStatus"]({ params: attempt })],
        [
          "integration.oauthComplete",
          c["server.integration"]["integration.oauthComplete"]({ params: attempt, payload: {} }),
        ],
        ["integration.oauthCancel", c["server.integration"]["integration.oauthCancel"]({ params: attempt })],
        ["credential.list", c["server.credential"]["credential.list"]({})],
        [
          "credential.activate",
          c["server.credential"]["credential.activate"]({ params: { credentialId: Credential.ID.make("cred_a") } }),
        ],
        [
          "credential.remove",
          c["server.credential"]["credential.remove"]({ params: { credentialId: Credential.ID.make("cred_a") } }),
        ],
        ["secret.list", c["server.secret"]["secret.list"]({})],
        ["secret.get", c["server.secret"]["secret.get"]({ params: { secret: "k" } })],
        ["secret.set", c["server.secret"]["secret.set"]({ params: { secret: "k" }, payload: { value: "v" } })],
        ["secret.remove", c["server.secret"]["secret.remove"]({ params: { secret: "k" } })],
        ["secret.readFile", c["server.secret"]["secret.readFile"]({ payload: { path: "/k" } })],
        ["secret.writeFile", c["server.secret"]["secret.writeFile"]({ payload: { path: "/k", content: "" } })],
        [
          "experimental.generate.decisions",
          c["server.generate"]["experimental.generate.decisions"]({ payload: decisionRequest }),
        ],
      ]

      const openCalls = (
        c: Client,
      ): ReadonlyArray<readonly [string, Effect.Effect<unknown, { readonly _tag: string }>]> => [
        ["server.ping", c["server.server"]["server.ping"]({})],
        ["plugin.list", c["server.plugin"]["plugin.list"]({})],
        ["experimental.server.concurrency", c["server.server"]["experimental.server.concurrency"]({})],
        ["experimental.server.requests", c["server.server"]["experimental.server.requests"]({})],
        ["harness.list", c["server.harness"]["harness.list"]()],
        ["harness.get", c["server.harness"]["harness.get"]({ params: { harness: "pi" } })],
        ["harness.models", c["server.harness"]["harness.models"]({ params: { harness: "pi" }, query: {} })],
        ["agent.list", c["server.agent"]["agent.list"]()],
        ["worktree.list", c["server.worktree"]["worktree.list"]({ headers: {} })],
        [
          "experimental.runtime.doctor",
          c["server.runtime"]["experimental.runtime.doctor"]({ payload: { harnesses: ["pi"] } }),
        ],
        ["experimental.usage.list", c["server.usage"]["experimental.usage.list"]({})],
        ["hook.executionEnd", c["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" })],
        ["hook.prompt", c["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: "{}" })],
      ]

      const bare = yield* client

      for (const [method, call] of protectedCalls(bare))
        assert.strictEqual(
          failureTag(yield* Effect.exit(call)),
          { "server.stop": "WrongInstance", "server.upgrade": "Forbidden" }[method] ?? "ProtocolRejected",
          method,
        )
      const w = yield* asSession(yield* client, id)

      for (const [method, call] of protectedCalls(w).filter(
        ([m]) =>
          !([] as ReadonlyArray<string>)
            .concat(ACCESS[m as keyof typeof ACCESS])
            .some((access) => access === "agent" || access === "session" || access === "open"),
      ))
        assert.strictEqual(failureTag(yield* Effect.exit(call)), "Forbidden", method)

      const refusal = (call: Effect.Effect<unknown, { readonly _tag: string }>) =>
        Effect.map(Effect.exit(call), (exit) =>
          Exit.isFailure(exit)
            ? Option.match(Cause.findErrorOption(exit.cause), {
                onNone: () => "defect",
                onSome: (e) => `${e._tag}: ${"message" in e ? String(e.message) : ""}`,
              })
            : "success",
        )

      const garbled = authed(bare, { ...cliHeaders(), [PROJECT_HEADER]: "prj_\xff" })

      for (const [method, call] of protectedCalls(garbled).filter(([m]) => !STABLE_CALLS.has(m)))
        assert.strictEqual(
          yield* refusal(call),
          `InvalidCaller: ${method}: the ${PROJECT_HEADER} header is not UTF-8`,
          method,
        )

      const elsewhere = yield* projectOf(yield* makeRepository)
      const misplaced = authed(bare, sessionHeaders({ sessionId: id, projectId: elsewhere }))

      for (const [method, call] of protectedCalls(misplaced))
        assert.match(yield* refusal(call), new RegExp(`^InvalidCaller: ${method} claims project ${elsewhere}`), method)
      const remote = authed(bare, peerHeaders(remoteId))
      yield* remote["server.remote"]["remote.hello"]({
        payload: { environmentId: remoteId, name: "r", callsMe: Environment.Name.make("a") },
      })

      for (const [method, call] of [...protectedCalls(remote), ...openCalls(remote)].filter(
        ([m]) => !REMOTE_CALLS.has(m) && !STABLE_CALLS.has(m),
      ))
        assert.strictEqual(yield* refusal(call), `InvalidCaller: a remote vibestd may not call ${method}`, method)
      const otherGeneration = authed(bare, { ...peerHeaders(remoteId), [GENERATION_HEADER]: String(GENERATION + 1) })

      for (const [method, call] of [...protectedCalls(otherGeneration), ...openCalls(otherGeneration)].filter(
        ([m]) => !STABLE_CALLS.has(m),
      ))
        assert.strictEqual(failureTag(yield* Effect.exit(call)), "ProtocolRejected", method)
      assert.deepInclude(yield* Effect.flip(otherGeneration["server.server"]["experimental.server.concurrency"]({})), {
        protocol: PROTOCOL,
        callerProtocol: null,
        generation: GENERATION,
        callerGeneration: String(GENERATION + 1),
      })
      assert.isTrue(REMOTE_CALLS.has("server.ping"))
      assert.match(
        yield* refusal(remote["server.server"]["server.stop"]({ payload: { instance: "x" } })),
        /^Forbidden: server\.stop is called by this machine's vibest CLI/,
      )
      assert.deepStrictEqual([...STABLE_CALLS].sort(), ["server.ping", "server.stop", "server.upgrade"])

      for (const endpoint of Object.values(VibestApi.groups).flatMap((group) => Object.values(group.endpoints)))
        assert.strictEqual(
          endpoint.middlewares.has(RemoteCallsMiddleware),
          !STABLE_CALLS.has(endpoint.identifier),
          endpoint.identifier,
        )

      const child = yield* w["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "from a session" },
      })

      assert.deepStrictEqual(yield* sessionStore.creatorOf(child.sessionId), { local: id })

      yield* a["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: {} })
      yield* w["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: { pid: 4242 } })
      assert.isDefined(yield* sessionStore.readyAt(id))
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.pid, 4242)

      yield* withHeaders(bare["server.plugin"]["plugin.list"]({}), protocolHeaders())
      assert.isArray((yield* w["server.mcp"]["mcp.list"]()).data)
      assert.isString((yield* w["server.codemode"]["experimental.codemode.declarations"]({ query: {} })).declarations)
      assert.isArray((yield* w["server.automation"]["automation.list"]({ headers: {}, query: {} })).data)
      yield* withHeaders(bare["server.server"]["experimental.server.concurrency"]({}), protocolHeaders())
      assert.isArray(
        (yield* withHeaders(
          bare["server.runtime"]["experimental.runtime.doctor"]({ payload: { harnesses: ["pi"] } }),
          protocolHeaders(),
        )).data,
      )
      yield* withHeaders(bare["server.usage"]["experimental.usage.list"]({}), protocolHeaders())
      assert.isArray((yield* withHeaders(bare["server.agent"]["agent.list"](), protocolHeaders())).data)
      yield* withHeaders(bare["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }), {
        ...protocolHeaders(),
        "vibest-session-id": id,
      })
      yield* withHeaders(bare["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }), {
        "vibest-protocol": "0",
        "vibest-session-id": id,
      })
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(
            withHeaders(bare["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: "{}" }), {
              "vibest-protocol": "0",
              "vibest-session-id": id,
            }),
          ),
        ),
        "ProtocolRejected",
      )

      const covered = [...protectedCalls(bare), ...openCalls(bare)].map(([method]) => method)

      const allEndpoints = Object.values(VibestApi.groups).flatMap((group) => Object.keys(group.endpoints))
      assert.sameMembers(covered, allEndpoints)
    }),
  )

  test(
    "WF10: a person who names no session is told to pass one",
    Effect.gen(function* () {
      const person = yield* asCli(yield* client, yield* makeRepository)
      const refused = yield* Effect.flip(person["server.workflow"]["experimental.workflow.list"]({ query: {} }))

      assert.strictEqual(refused._tag, "NoCallingSession")
      assert.strictEqual("action" in refused && refused.action, "Run `vibest workflow ls --session <id>`.")
    }),
  )

  test(
    "one socket does not keep a caller: sequential and concurrent requests stay on their own headers",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const raw = yield* client
      const cli = yield* asCli(raw, repo)
      const spawner = yield* asEntry(raw, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)
      const environmentId = (yield* Identity.Service).id
      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      const session = yield* asSession(raw, id)
      yield* (yield* FakeRuntime).seedAgent("test/p1")

      const entry = (yield* cli["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "claude",
          harnessSession: "continue",
          terminal: { id: "test/p1" },
        },
      })).sessionId

      yield* session["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: entry },
        payload: { text: "first" },
      })
      assert.match((yield* latestSend(entry))!.text, /first/)
      const listed = (yield* cli["server.session"]["session.list"]({ headers: {}, query: {} })).data
      assert.include(
        listed.map((w) => w.sessionId),
        id,
      )

      const [sent, got, stranger] = yield* Effect.all(
        [
          session["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: entry },
            payload: { text: "second" },
          }),
          cli["server.session"]["session.get"]({ params: { sessionId: id } }),
          Effect.exit(
            Effect.flatMap(asSession(raw, "nope"), (s) =>
              s["server.session"]["session.send"]({
                headers: {},
                params: { sessionId: entry },
                payload: { text: "x" },
              }),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      )

      assert.deepStrictEqual(sent, { environmentId, sessionId: entry })
      assert.strictEqual(got.session.sessionId, id)
      assert.strictEqual(failureTag(stranger), "SessionNotFound")
      assert.match((yield* latestSend(entry))!.text, /second/)
    }),
  )
})
