import fs from "node:fs/promises"

import { Schema } from "effect"

import type { BenchFixture } from "./seed.ts"

const PROJECT_HEADER = "vibest-project-id"
const SESSION_HEADER = "vibest-session-id"

export interface RequestSpec {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  readonly path: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly contentType?: string
}

export interface OperationDef {
  readonly name: string
  readonly build: (seq: number, slot: number) => RequestSpec
  readonly verify?: (status: number, body: string, seq: number, slot: number) => void
  readonly beforePhase?: () => Promise<void>
  readonly afterOperation?: () => Promise<void>
}

export interface ApiClient {
  readonly call: (spec: RequestSpec) => Promise<{ readonly status: number; readonly body: string }>
}

const expect = (condition: boolean, message: string) => {
  if (!condition) throw new Error(`benchmark verification failed: ${message}`)
}

const jsonDecoder = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema))

const decodePing = jsonDecoder(Schema.Struct({ protocol: Schema.Number }))

const decodeConcurrency = jsonDecoder(
  Schema.Struct({ problems: Schema.Array(Schema.String), unsupported: Schema.Array(Schema.String) }),
)

const decodeDataList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.Unknown) }))
const decodeStringList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.String) }))
const decodeProjectRepo = Schema.Struct({ path: Schema.String, identity: Schema.NullOr(Schema.String) })

const decodeProjectInfo = jsonDecoder(
  Schema.Struct({
    projectId: Schema.String,
    archivedAt: Schema.NullOr(Schema.Number),
    repositories: Schema.Array(decodeProjectRepo),
  }),
)

const decodeProjectList = jsonDecoder(
  Schema.Struct({
    data: Schema.Array(Schema.Struct({ projectId: Schema.String, repositories: Schema.Array(decodeProjectRepo) })),
  }),
)

const decodeProjectCurrent = jsonDecoder(Schema.Struct({ directory: Schema.String }))

const decodeSessionPage = jsonDecoder(
  Schema.Struct({
    data: Schema.Array(Schema.Struct({ sessionId: Schema.String })),
    cursor: Schema.optional(Schema.Struct({ next: Schema.optional(Schema.NullOr(Schema.String)) })),
  }),
)

const decodeSessionGet = jsonDecoder(
  Schema.Struct({ session: Schema.Struct({ sessionId: Schema.String }), reply: Schema.NullOr(Schema.String) }),
)

const decodeSessionAck = jsonDecoder(Schema.Struct({ sessionId: Schema.String }))
const decodeSessionEdges = jsonDecoder(Schema.Struct({ edges: Schema.Array(Schema.Unknown) }))

const decodeSessionStatuses = jsonDecoder(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      git: Schema.NullOr(Schema.Struct({ type: Schema.String, branch: Schema.optional(Schema.String) })),
    }),
  ),
)

const decodeContextUsage = jsonDecoder(Schema.Struct({ data: Schema.Unknown }))
const decodeInboxWait = jsonDecoder(Schema.Struct({ ready: Schema.Boolean }))

const decodeWorktreeList = jsonDecoder(
  Schema.Struct({
    data: Schema.Array(Schema.Struct({ projectId: Schema.String, worktrees: Schema.Array(Schema.Unknown) })),
  }),
)

const decodeAgentList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.Struct({ agentId: Schema.String })) }))
const decodeHarnessInfo = jsonDecoder(Schema.Struct({ harnessId: Schema.String }))

const decodeHarnessList = jsonDecoder(
  Schema.Struct({ data: Schema.Array(Schema.Struct({ harnessId: Schema.String })) }),
)

const decodeMcpServer = jsonDecoder(Schema.Struct({ name: Schema.String }))
const decodeMcpList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.Struct({ name: Schema.String })) }))
const decodeDecls = jsonDecoder(Schema.Struct({ declarations: Schema.String }))
const decodeCodeMode = jsonDecoder(Schema.Struct({ outcome: Schema.String, value: Schema.optional(Schema.Unknown) }))

const decodeAutomation = jsonDecoder(
  Schema.Struct({ automationId: Schema.String, status: Schema.optional(Schema.String) }),
)

const decodeAutomationList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.Struct({ name: Schema.String })) }))
const decodeWorkflow = jsonDecoder(Schema.Struct({ workflowRunId: Schema.String, status: Schema.String }))

const decodeWorkflowList = jsonDecoder(
  Schema.Struct({ data: Schema.Array(Schema.Struct({ workflowRunId: Schema.String })) }),
)

const decodeCredentialList = jsonDecoder(
  Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })) }),
)

const decodeSecret = jsonDecoder(Schema.Struct({ name: Schema.String }))
const decodeSecretList = jsonDecoder(Schema.Struct({ data: Schema.Array(Schema.Struct({ name: Schema.String })) }))
const decodeSecretRead = jsonDecoder(Schema.Struct({ content: Schema.String }))
const decodeIssueInfo = jsonDecoder(Schema.Struct({ issueId: Schema.String, status: Schema.String }))

const decodeIssueGet = jsonDecoder(
  Schema.Struct({ issue: Schema.Struct({ issueId: Schema.String }), sessions: Schema.Array(Schema.Unknown) }),
)

const decodeAttentionOpen = jsonDecoder(Schema.Struct({ attentionId: Schema.String }))

const decodeAttentionResolve = jsonDecoder(
  Schema.Struct({ data: Schema.Array(Schema.Struct({ resolvedAt: Schema.NullOr(Schema.Number) })) }),
)

const decodeWebOpen = jsonDecoder(Schema.Struct({ url: Schema.String }))

export const buildOperations = (
  fixture: BenchFixture,
  client: ApiClient,
  secretOutputPrefix: string,
): ReadonlyArray<OperationDef> => {
  const mcpCreated: Array<string> = []
  const automationCreated: Array<string> = []
  const secretCreated: Array<string> = []
  const attentionCreated: Array<string> = []
  const credentialCreated: Array<string> = []
  let lastSecretSlot = 0
  let lastCreatedIssueId = ""

  const primaryProjectHeader = { [PROJECT_HEADER]: fixture.primaryProjectId }
  const mutationProjectHeader = { [PROJECT_HEADER]: fixture.mutationProjectId }
  const hookSessionHeader = { [SESSION_HEADER]: `${fixture.sessions.hook};process=1` }

  const takeFrom = (pool: Array<string>, label: string) => {
    const id = pool.pop()

    if (id === undefined) throw new Error(`benchmark pool exhausted for ${label}`)

    return id
  }

  return [
    {
      name: "server.ping",
      build: () => ({ method: "GET", path: "/api/server/ping" }),
      verify: (_s, body) => expect(decodePing(body).protocol > 0, "server.ping missing protocol"),
    },
    {
      name: "experimental.server.concurrency",
      build: () => ({ method: "GET", path: "/api/experimental/server/concurrency" }),
      verify: (_s, body) => void decodeConcurrency(body),
    },
    {
      name: "experimental.server.requests",
      build: () => ({ method: "GET", path: "/api/experimental/server/requests" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "project.list",
      build: () => ({ method: "GET", path: "/api/project" }),
      verify: (_s, body) => {
        const list = decodeProjectList(body).data
        expect(list.length === 18, `project.list expected 18 active projects, got ${list.length}`)
        const primary = list.find((p) => p.projectId === fixture.primaryProjectId)
        expect(
          primary?.repositories[0]?.identity === fixture.primaryRemoteIdentity,
          "project.list primary remote mismatch",
        )
      },
    },
    {
      name: "project.locate",
      build: () => ({
        method: "GET",
        path: `/api/project/location?directory=${encodeURIComponent(fixture.primaryProjectDir)}`,
      }),
      verify: (_s, body) => {
        const data = decodeProjectInfo(body)
        expect(
          data.projectId === fixture.primaryProjectId &&
            data.repositories[0]?.path === fixture.primaryProjectDir &&
            data.repositories[0]?.identity === fixture.primaryRemoteIdentity,
          "project.locate mismatch",
        )
      },
    },
    {
      name: "project.locate[worktree]",
      build: () => ({
        method: "GET",
        path: `/api/project/location?directory=${encodeURIComponent(fixture.primaryWorktreeDir)}`,
      }),
      verify: (_s, body) => {
        const data = decodeProjectInfo(body)
        expect(
          data.projectId === fixture.primaryProjectId &&
            data.repositories[0]?.path === fixture.primaryProjectDir &&
            data.repositories[0]?.identity === fixture.primaryRemoteIdentity,
          "project.locate[worktree] mismatch",
        )
      },
    },
    {
      name: "project.add",
      build: () => ({
        method: "POST",
        path: "/api/project/location",
        body: JSON.stringify({ directory: fixture.primaryProjectDir }),
      }),
      verify: (_s, body) => {
        const data = decodeProjectInfo(body)
        expect(
          data.projectId === fixture.primaryProjectId &&
            data.archivedAt === null &&
            data.repositories[0]?.identity === fixture.primaryRemoteIdentity,
          "project.add mismatch",
        )
      },
    },
    {
      name: "project.current",
      build: () => ({ method: "GET", path: "/api/project/current", headers: primaryProjectHeader }),
      verify: (_s, body) =>
        expect(decodeProjectCurrent(body).directory.includes(fixture.primaryProjectId), "project.current"),
    },
    {
      name: "project.search",
      build: () => ({
        method: "GET",
        path: "/api/project/current/search?query=architecture",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => expect(decodeStringList(body).data.length >= 10, "project.search expected >=10 hits"),
    },
    {
      name: "session.list",
      build: () => ({ method: "GET", path: "/api/session?allProjects=true" }),
      verify: (_s, body) => expect(decodeSessionPage(body).data.length === 40, "session.list expected 40"),
    },
    {
      name: "session.list[stopped]",
      build: () => ({ method: "GET", path: "/api/session?stopped=true&allProjects=true" }),
      verify: (_s, body) => {
        const page = decodeSessionPage(body)
        expect(page.data.length === 50 && page.cursor?.next !== undefined, "session.list[stopped] bad page")
      },
    },
    {
      name: "session.get",
      build: () => ({ method: "GET", path: `/api/session/${fixture.sessions.get}` }),
      verify: (_s, body) => expect(decodeSessionGet(body).session.sessionId === fixture.sessions.get, "session.get"),
    },
    {
      name: "session.status",
      build: () => ({ method: "GET", path: "/api/session/status", headers: primaryProjectHeader }),
      verify: (_s, body) => {
        const map = decodeSessionStatuses(body)
        const entry = map[fixture.sessions.get]
        expect(
          Object.keys(map).length === 20 && entry?.git?.type === "known" && entry.git.branch === "main",
          "session.status mismatch",
        )
      },
    },
    {
      name: "session.send",
      build: (seq) => ({
        method: "POST",
        path: `/api/session/${fixture.sessions.sendTarget}/send`,
        body: JSON.stringify({ text: `bench send payload ${seq}` }),
      }),
      verify: (_s, body) => expect(decodeSessionAck(body).sessionId === fixture.sessions.sendTarget, "session.send"),
      afterOperation: async () => {
        const res = await client.call({
          method: "GET",
          path: `/api/experimental/session/${fixture.sessions.sendTarget}/inbox`,
        })

        expect(res.status === 200 && decodeDataList(res.body).data.length > 0, "session.send did not enqueue inbox")
      },
    },
    {
      name: "session.markSeen",
      build: () => ({ method: "POST", path: `/api/session/${fixture.sessions.markSeen}/mark-seen` }),
      verify: (_s, body) => expect(decodeSessionAck(body).sessionId === fixture.sessions.markSeen, "session.markSeen"),
    },
    {
      name: "session.link",
      build: () => ({
        method: "POST",
        path: "/api/session/link",
        headers: primaryProjectHeader,
        body: JSON.stringify({
          spec: {
            type: "directed",
            from: [{ environmentId: fixture.identityId, sessionId: fixture.sessions.linkFrom }],
            to: [{ environmentId: fixture.identityId, sessionId: fixture.sessions.linkTo }],
          },
        }),
      }),
      verify: (_s, body) => void decodeSessionEdges(body),
    },
    {
      name: "session.unlink",
      build: () => ({
        method: "POST",
        path: "/api/session/unlink",
        headers: primaryProjectHeader,
        body: JSON.stringify({
          spec: {
            type: "directed",
            from: [{ environmentId: fixture.identityId, sessionId: fixture.sessions.linkFrom }],
            to: [{ environmentId: fixture.identityId, sessionId: fixture.sessions.unlinkTo }],
          },
        }),
      }),
      verify: (_s, body) => void decodeSessionEdges(body),
    },
    {
      name: "experimental.session.log",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.richLog}/log` }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "session.log empty"),
    },
    {
      name: "experimental.session.message.list",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.transcript}/message` }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "session.message.list empty"),
    },
    {
      name: "experimental.session.inbox.list",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.inboxWait}/inbox` }),
      verify: (_s, body) => expect(decodeDataList(body).data.length >= 1, "session.inbox.list empty"),
    },
    {
      name: "experimental.session.permission.list",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.get}/permission` }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "experimental.session.form.list",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.get}/form` }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "experimental.session.contextUsage",
      build: () => ({ method: "GET", path: `/api/experimental/session/${fixture.sessions.get}/context/usage` }),
      verify: (_s, body) => void decodeContextUsage(body),
    },
    {
      name: "inbox.take",
      build: () => ({
        method: "POST",
        path: "/api/inbox/take",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxEmpty};process=1` },
        body: JSON.stringify({}),
      }),
      verify: (status) => expect(status === 204, `inbox.take expected 204, got ${status}`),
    },
    {
      name: "inbox.wait",
      build: () => ({
        method: "POST",
        path: "/api/inbox/wait",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxWait};process=1` },
      }),
      verify: (_s, body) => expect(decodeInboxWait(body).ready, "inbox.wait expected ready=true"),
    },
    {
      name: "hook.ready",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/ready",
        headers: hookSessionHeader,
        body: JSON.stringify({ harnessSessionId: "bench-hook-conv" }),
      }),
      verify: (status) => expect(status === 204 || status === 200, `hook.ready status ${status}`),
    },
    {
      name: "hook.prompt",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/prompt",
        headers: hookSessionHeader,
        contentType: "text/plain",
        body: JSON.stringify({ type: "compaction", running: false }),
      }),
      verify: (status) => expect(status === 204 || status === 200, `hook.prompt status ${status}`),
    },
    {
      name: "hook.executionEnd",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/execution-end",
        headers: hookSessionHeader,
        contentType: "text/plain",
        body: JSON.stringify({ type: "noop" }),
      }),
      verify: (status) => expect(status === 204 || status === 200, `hook.executionEnd status ${status}`),
    },
    {
      name: "hook.guard",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/guard",
        headers: hookSessionHeader,
        contentType: "text/plain",
        body: JSON.stringify({
          tool_name: "Bash",
          tool_input: { command: "ls -la" },
          cwd: fixture.primaryProjectDir,
        }),
      }),
      verify: (status) => expect(status === 204 || status === 200, `hook.guard status ${status}`),
    },
    {
      name: "hook.request",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/request",
        headers: hookSessionHeader,
        contentType: "text/plain",
        body: JSON.stringify({ type: "settled", tool_name: "Bash", tool_input: { command: "ls -la" } }),
      }),
      verify: (status) => expect(status === 204 || status === 200, `hook.request status ${status}`),
    },
    {
      name: "worktree.list",
      build: () => ({ method: "GET", path: "/api/worktree" }),
      verify: (_s, body) => {
        const primary = decodeWorktreeList(body).data.find((p) => p.projectId === fixture.primaryProjectId)
        expect(primary?.worktrees.length === fixture.managedWorktrees.length, "worktree.list mismatch")
      },
    },
    {
      name: "agent.list",
      build: () => ({ method: "GET", path: "/api/agent" }),
      verify: (_s, body) =>
        expect(
          decodeAgentList(body).data.some((a) => a.agentId === "general"),
          "agent.list",
        ),
    },
    {
      name: "experimental.agent.outdated",
      build: () => ({ method: "GET", path: "/api/experimental/agent/outdated" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "harness.list",
      build: () => ({ method: "GET", path: "/api/harness" }),
      verify: (_s, body) =>
        expect(
          decodeHarnessList(body).data.some((h) => h.harnessId === "claude"),
          "harness.list",
        ),
    },
    {
      name: "harness.get",
      build: () => ({ method: "GET", path: "/api/harness/claude" }),
      verify: (_s, body) => expect(decodeHarnessInfo(body).harnessId === "claude", "harness.get"),
    },
    {
      name: "plugin.list",
      build: () => ({ method: "GET", path: "/api/plugin" }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "plugin.list empty"),
    },
    {
      name: "mcp.list",
      build: () => ({ method: "GET", path: "/api/mcp" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "mcp.tools",
      build: () => ({ method: "GET", path: "/api/mcp/tool" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "mcp.search",
      build: () => ({ method: "GET", path: "/api/mcp/tool/search?query=test" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "mcp.add",
      build: (seq) => {
        const name = `bench-mcp-${seq}`
        mcpCreated.push(name)

        return {
          method: "PUT",
          path: `/api/mcp/server/${name}`,
          body: JSON.stringify({ type: "local", command: ["echo"], disabled: true }),
        }
      },
      verify: (_s, body, seq) => expect(decodeMcpServer(body).name === `bench-mcp-${seq}`, "mcp.add mismatch"),
    },
    {
      name: "mcp.remove",
      build: () => ({ method: "DELETE", path: `/api/mcp/server/${takeFrom(mcpCreated, "mcp.remove")}` }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/mcp" })
        const left = decodeMcpList(res.body).data.filter((i) => i.name.startsWith("bench-mcp-"))
        expect(res.status === 200 && left.length === 0, "mcp.remove left servers behind")
      },
    },
    {
      name: "experimental.codemode.declarations",
      build: () => ({ method: "GET", path: "/api/experimental/codemode/declarations" }),
      verify: (_s, body) => expect(decodeDecls(body).declarations.length > 100, "codemode.declarations empty"),
    },
    {
      name: "experimental.codemode.execute",
      build: () => ({
        method: "POST",
        path: "/api/experimental/codemode/execute",
        body: JSON.stringify({ code: "return 1 + 1" }),
      }),
      verify: (_s, body) => {
        const data = decodeCodeMode(body)
        expect(data.outcome === "succeeded" && data.value === 2, "codemode.execute mismatch")
      },
    },
    {
      name: "automation.list",
      build: () => ({ method: "GET", path: "/api/automation" }),
      verify: (_s, body) => expect(decodeDataList(body).data.length === 20, "automation.list expected 20"),
    },
    {
      name: "automation.get",
      build: () => ({ method: "GET", path: `/api/automation/${fixture.automationGetId}` }),
      verify: (_s, body) => expect(decodeAutomation(body).automationId === fixture.automationGetId, "automation.get"),
    },
    {
      name: "automation.create",
      build: (seq) => ({
        method: "POST",
        path: "/api/automation",
        headers: primaryProjectHeader,
        body: JSON.stringify({
          name: `bench-tmp-${seq}`,
          trigger: { type: "every", every: "24 hours" },
          action: { type: "code", codeFile: "bench-auto.js" },
        }),
      }),
      verify: (_s, body) => void automationCreated.push(decodeAutomation(body).automationId),
    },
    {
      name: "automation.update",
      build: () => ({
        method: "PATCH",
        path: `/api/automation/${fixture.automationUpdateId}`,
        body: JSON.stringify({ trigger: { type: "every", every: "24 hours" } }),
      }),
      verify: (_s, body) =>
        expect(decodeAutomation(body).automationId === fixture.automationUpdateId, "automation.update"),
    },
    {
      name: "automation.pause",
      build: () => ({ method: "POST", path: `/api/automation/${fixture.automationUpdateId}/pause` }),
      verify: (_s, body) => expect(decodeAutomation(body).status === "paused", "automation.pause"),
    },
    {
      name: "automation.resume",
      build: () => ({ method: "POST", path: `/api/automation/${fixture.automationUpdateId}/resume` }),
      verify: (_s, body) => expect(decodeAutomation(body).status === "active", "automation.resume"),
    },
    {
      name: "automation.remove",
      build: () => ({ method: "DELETE", path: `/api/automation/${takeFrom(automationCreated, "automation.remove")}` }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/automation" })
        const left = decodeAutomationList(res.body).data.filter((a) => a.name.startsWith("bench-tmp-"))
        expect(left.length === 0, "automation.remove left rows")
      },
    },
    {
      name: "automation.runNow",
      build: () => ({ method: "POST", path: `/api/automation/${fixture.automationRunNowId}/run-now` }),
      verify: (_s, body) =>
        expect(decodeAutomation(body).automationId === fixture.automationRunNowId, "automation.runNow"),
    },
    {
      name: "experimental.workflow.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/workflow?sessionId=${encodeURIComponent(fixture.sessions.workflowCreator)}`,
      }),
      verify: (_s, body) =>
        expect(
          decodeWorkflowList(body).data.some((r) => r.workflowRunId === fixture.workflowRunId),
          "workflow.list",
        ),
    },
    {
      name: "experimental.workflow.get",
      build: () => ({ method: "GET", path: `/api/experimental/workflow/${fixture.workflowRunId}` }),
      verify: (_s, body) => {
        const run = decodeWorkflow(body)
        expect(run.workflowRunId === fixture.workflowRunId && run.status === "completed", "workflow.get")
      },
    },
    {
      name: "experimental.workflow.run",
      build: () => ({
        method: "POST",
        path: "/api/experimental/workflow",
        headers: { [SESSION_HEADER]: `${fixture.sessions.workflowCreator};process=1` },
        body: JSON.stringify({ codeFile: "bench-workflow.js" }),
      }),
      verify: (_s, body) => expect(decodeWorkflow(body).status === "running", "workflow.run"),
    },
    {
      name: "experimental.workflow.stop",
      build: () => ({ method: "POST", path: `/api/experimental/workflow/${fixture.workflowRunId}/stop` }),
      verify: (_s, body) => expect(decodeWorkflow(body).workflowRunId === fixture.workflowRunId, "workflow.stop"),
    },
    {
      name: "integration.list",
      build: () => ({ method: "GET", path: "/api/integration" }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "integration.list empty"),
    },
    {
      name: "integration.connectKey",
      build: (seq) => ({
        method: "POST",
        path: "/api/integration/openai/connect/key",
        body: JSON.stringify({ key: `sk-bench-tmp-${seq}`, label: `bench-tmp-${seq}` }),
      }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/credential" })
        expect(res.status === 200, `credential list returned ${res.status}`)

        for (const entry of decodeCredentialList(res.body).data) {
          if (entry.label.startsWith("bench-tmp-")) credentialCreated.push(entry.id)
        }

        expect(credentialCreated.length > 0, "integration.connectKey persisted no credentials")
      },
    },
    {
      name: "credential.list",
      build: () => ({ method: "GET", path: "/api/credential" }),
      verify: (_s, body) => expect(decodeDataList(body).data.length >= 2, "credential.list expected >=2"),
    },
    {
      name: "credential.activate",
      build: () => ({ method: "POST", path: `/api/credential/${fixture.credentialActivateId}/activate` }),
    },
    {
      name: "credential.remove",
      build: () => ({ method: "DELETE", path: `/api/credential/${takeFrom(credentialCreated, "credential.remove")}` }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/credential" })
        const left = decodeCredentialList(res.body).data.filter((i) => i.label.startsWith("bench-tmp-"))
        expect(left.length === 0, "credential.remove left rows")
      },
    },
    {
      name: "secret.list",
      build: () => ({ method: "GET", path: "/api/secret" }),
      verify: (_s, body) => expect(decodeDataList(body).data.length >= 5, "secret.list expected >=5"),
    },
    {
      name: "secret.get",
      build: () => ({ method: "GET", path: "/api/secret/bench-secret-1" }),
      verify: (_s, body) => expect(decodeSecret(body).name === "bench-secret-1", "secret.get"),
    },
    {
      name: "secret.set",
      build: (seq) => {
        const name = `bench-tmp-${seq}`
        secretCreated.push(name)

        return {
          method: "PUT",
          path: `/api/secret/${name}`,
          body: JSON.stringify({ value: `bench-secret-tmp-${seq}`, description: "bench" }),
        }
      },
      verify: (status) => expect(status === 204, `secret.set expected 204, got ${status}`),
    },
    {
      name: "secret.remove",
      build: () => ({ method: "DELETE", path: `/api/secret/${takeFrom(secretCreated, "secret.remove")}` }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/secret" })
        const left = decodeSecretList(res.body).data.filter((s) => s.name.startsWith("bench-tmp-"))
        expect(left.length === 0, "secret.remove left secrets")
      },
    },
    {
      name: "secret.readFile",
      build: () => ({
        method: "POST",
        path: "/api/secret/file/read",
        body: JSON.stringify({ path: fixture.sampleSecretFile }),
      }),
      verify: (_s, body) => {
        const { content } = decodeSecretRead(body)
        expect(
          content.includes("<vibest-secret:bench-secret-1>") && !content.includes("bench-secret-value-0001"),
          "secret.readFile failed to redact",
        )
      },
    },
    {
      name: "secret.writeFile",
      build: (_seq, slot) => {
        lastSecretSlot = slot

        return {
          method: "POST",
          path: "/api/secret/file/write",
          body: JSON.stringify({
            path: `${secretOutputPrefix}-${slot}.txt`,
            content: "TOKEN=<vibest-secret:bench-secret-1>\nMODE=bench\n",
          }),
        }
      },
      afterOperation: async () => {
        const written = await fs.readFile(`${secretOutputPrefix}-${lastSecretSlot}.txt`, "utf8")
        expect(written.includes("TOKEN=bench-secret-value-0001"), "secret.writeFile did not expand secret")
      },
    },
    {
      name: "issue.list",
      build: () => ({ method: "GET", path: "/api/issue", headers: primaryProjectHeader }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "issue.list empty"),
    },
    {
      name: "issue.get",
      build: () => ({ method: "GET", path: `/api/issue/${fixture.issueId}`, headers: primaryProjectHeader }),
      verify: (_s, body) => expect(decodeIssueGet(body).issue.issueId === fixture.issueId, "issue.get"),
    },
    {
      name: "issue.create",
      build: (seq) => ({
        method: "POST",
        path: "/api/issue",
        headers: mutationProjectHeader,
        body: JSON.stringify({ title: `Bench issue ${seq}` }),
      }),
      verify: (_s, body) => {
        lastCreatedIssueId = decodeIssueInfo(body).issueId
      },
      afterOperation: async () => {
        const res = await client.call({
          method: "GET",
          path: `/api/issue/${lastCreatedIssueId}`,
          headers: mutationProjectHeader,
        })

        expect(res.status === 200, "issue.create persisted check failed")
      },
    },
    {
      name: "issue.update",
      build: () => ({
        method: "PATCH",
        path: `/api/issue/${fixture.issueId}`,
        headers: primaryProjectHeader,
        body: JSON.stringify({ status: "in_progress" }),
      }),
      verify: (_s, body) => {
        const issue = decodeIssueInfo(body)
        expect(issue.issueId === fixture.issueId && issue.status === "in_progress", "issue.update")
      },
    },
    {
      name: "attention.list",
      build: () => ({ method: "GET", path: "/api/attention", headers: primaryProjectHeader }),
      verify: (_s, body) => expect(decodeDataList(body).data.length > 0, "attention.list empty"),
    },
    {
      name: "attention.open",
      build: (seq) => ({
        method: "POST",
        path: "/api/attention",
        headers: mutationProjectHeader,
        body: JSON.stringify({ summary: `Bench attention ${seq}` }),
      }),
      verify: (_s, body) => void attentionCreated.push(decodeAttentionOpen(body).attentionId),
    },
    {
      name: "attention.resolve",
      build: () => ({
        method: "POST",
        path: "/api/attention/resolve",
        headers: mutationProjectHeader,
        body: JSON.stringify({ attentionId: takeFrom(attentionCreated, "attention.resolve") }),
      }),
      verify: (_s, body) =>
        expect(decodeAttentionResolve(body).data[0]?.resolvedAt !== null, "attention.resolve expected resolvedAt"),
    },
    {
      name: "experimental.attention.ui",
      build: () => ({
        method: "GET",
        path: `/api/experimental/attention/${fixture.attentionUiId}/ui`,
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => expect(body.includes("Approve release?"), "attention.ui missing compiled text"),
    },
    {
      name: "experimental.usage.list",
      build: () => ({ method: "GET", path: "/api/experimental/usage" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "environment.list",
      build: () => ({ method: "GET", path: "/api/environment" }),
      verify: (_s, body) => void decodeDataList(body),
    },
    {
      name: "fs.read",
      build: () => ({
        method: "GET",
        path: `/api/fs/read?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&path=${encodeURIComponent("src/file-00.ts")}`,
      }),
      verify: (_s, body) => expect(body.includes("MODULE_0"), "fs.read missing file content"),
    },
    {
      name: "fs.find",
      build: () => ({
        method: "GET",
        path: `/api/fs/find?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&query=file`,
      }),
      verify: (_s, body) => expect(decodeDataList(body).data.length >= 40, "fs.find expected >=40 matches"),
    },
    {
      name: "web.open",
      build: () => ({ method: "POST", path: "/api/web", body: JSON.stringify({ next: "/" }) }),
      verify: (_s, body) => expect(decodeWebOpen(body).url.startsWith("http"), "web.open missing url"),
    },
  ]
}
