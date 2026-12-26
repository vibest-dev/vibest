import { PROJECT_HEADER, SESSION_HEADER } from "@vibest/schema/headers"
import { Schema } from "effect"

import type { BenchFixture } from "./seed.ts"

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
  readonly afterCall?: (status: number, body: string) => void
  readonly beforePhase?: () => Promise<void>
  readonly afterOperation?: () => Promise<void>
}

export interface ApiClient {
  readonly call: (spec: RequestSpec) => Promise<{ readonly status: number; readonly body: string }>
}

const decodeAutomationId = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ automationId: Schema.optional(Schema.String) })),
)

const decodeAttentionId = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ attentionId: Schema.optional(Schema.String) })),
)

const decodeCredentialList = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
    }),
  ),
)

export const buildOperations = (fixture: BenchFixture, client: ApiClient): ReadonlyArray<OperationDef> => {
  const mcpCreated: Array<string> = []
  const automationCreated: Array<string> = []
  const secretCreated: Array<string> = []
  const attentionCreated: Array<string> = []
  const credentialCreated: Array<string> = []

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
    },
    {
      name: "experimental.server.concurrency",
      build: () => ({ method: "GET", path: "/api/experimental/server/concurrency" }),
    },
    {
      name: "experimental.server.requests",
      build: () => ({ method: "GET", path: "/api/experimental/server/requests" }),
    },
    {
      name: "project.list",
      build: () => ({ method: "GET", path: "/api/project" }),
    },
    {
      name: "project.locate",
      build: () => ({
        method: "GET",
        path: `/api/project/location?directory=${encodeURIComponent(fixture.primaryProjectDir)}`,
      }),
    },
    {
      name: "project.add",
      build: () => ({
        method: "POST",
        path: "/api/project/location",
        body: JSON.stringify({ directory: fixture.primaryProjectDir }),
      }),
    },
    {
      name: "project.current",
      build: () => ({
        method: "GET",
        path: "/api/project/current",
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "project.search",
      build: () => ({
        method: "GET",
        path: "/api/project/current/search?query=architecture",
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "session.list",
      build: () => ({ method: "GET", path: "/api/session?allProjects=true" }),
    },
    {
      name: "session.list[stopped]",
      build: () => ({ method: "GET", path: "/api/session?stopped=true&allProjects=true" }),
    },
    {
      name: "session.get",
      build: () => ({ method: "GET", path: `/api/session/${fixture.sessions.get}` }),
    },
    {
      name: "session.status",
      build: () => ({
        method: "GET",
        path: "/api/session/status",
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "session.send",
      build: (seq) => ({
        method: "POST",
        path: `/api/session/${fixture.sessions.sendTarget}/send`,
        body: JSON.stringify({ text: `bench send payload ${seq}` }),
      }),
    },
    {
      name: "session.markSeen",
      build: () => ({
        method: "POST",
        path: `/api/session/${fixture.sessions.markSeen}/mark-seen`,
      }),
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
    },
    {
      name: "experimental.session.log",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.richLog}/log`,
      }),
    },
    {
      name: "experimental.session.requestList",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.get}/request`,
      }),
    },
    {
      name: "experimental.session.transcript",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.transcript}/transcript`,
      }),
    },
    {
      name: "inbox.take",
      build: () => ({
        method: "POST",
        path: "/api/inbox/take",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxEmpty};process=1` },
        body: JSON.stringify({}),
      }),
    },
    {
      name: "inbox.wait",
      build: () => ({
        method: "POST",
        path: "/api/inbox/wait",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxWait};process=1` },
      }),
    },
    {
      name: "hook.ready",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/ready",
        headers: hookSessionHeader,
        body: JSON.stringify({ harnessSessionId: "bench-hook-conv" }),
      }),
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
    },
    {
      name: "hook.request",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/request",
        headers: hookSessionHeader,
        contentType: "text/plain",
        body: JSON.stringify({
          type: "settled",
          tool_name: "Bash",
          tool_input: { command: "ls -la" },
        }),
      }),
    },
    {
      name: "worktree.list",
      build: () => ({ method: "GET", path: "/api/worktree" }),
    },
    {
      name: "agent.list",
      build: () => ({ method: "GET", path: "/api/agent" }),
    },
    {
      name: "experimental.agent.outdated",
      build: () => ({ method: "GET", path: "/api/experimental/agent/outdated" }),
    },
    {
      name: "harness.list",
      build: () => ({ method: "GET", path: "/api/harness" }),
    },
    {
      name: "harness.get",
      build: () => ({ method: "GET", path: "/api/harness/claude" }),
    },
    {
      name: "plugin.list",
      build: () => ({ method: "GET", path: "/api/plugin" }),
    },
    {
      name: "mcp.list",
      build: () => ({ method: "GET", path: "/api/mcp" }),
    },
    {
      name: "mcp.tools",
      build: () => ({ method: "GET", path: "/api/mcp/tool" }),
    },
    {
      name: "mcp.search",
      build: () => ({ method: "GET", path: "/api/mcp/tool/search?query=test" }),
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
    },
    {
      name: "mcp.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/mcp/server/${takeFrom(mcpCreated, "mcp.remove")}`,
      }),
    },
    {
      name: "experimental.codemode.declarations",
      build: () => ({ method: "GET", path: "/api/experimental/codemode/declarations" }),
    },
    {
      name: "experimental.codemode.execute",
      build: () => ({
        method: "POST",
        path: "/api/experimental/codemode/execute",
        body: JSON.stringify({ code: "return 1 + 1" }),
      }),
    },
    {
      name: "automation.list",
      build: () => ({ method: "GET", path: "/api/automation" }),
    },
    {
      name: "automation.get",
      build: () => ({ method: "GET", path: `/api/automation/${fixture.automationGetId}` }),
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
      afterCall: (_status, body) => {
        const parsed = decodeAutomationId(body)

        if (parsed.automationId) automationCreated.push(parsed.automationId)
      },
    },
    {
      name: "automation.update",
      build: () => ({
        method: "PATCH",
        path: `/api/automation/${fixture.automationUpdateId}`,
        body: JSON.stringify({ trigger: { type: "every", every: "24 hours" } }),
      }),
    },
    {
      name: "automation.pause",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationUpdateId}/pause`,
      }),
    },
    {
      name: "automation.resume",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationUpdateId}/resume`,
      }),
    },
    {
      name: "automation.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/automation/${takeFrom(automationCreated, "automation.remove")}`,
      }),
    },
    {
      name: "automation.runNow",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationRunNowId}/run-now`,
      }),
    },
    {
      name: "experimental.workflow.get",
      build: () => ({
        method: "GET",
        path: `/api/experimental/workflow/${fixture.workflowRunId}`,
      }),
    },
    {
      name: "experimental.workflow.run",
      build: () => ({
        method: "POST",
        path: "/api/experimental/workflow",
        headers: { [SESSION_HEADER]: `${fixture.sessions.workflowCreator};process=1` },
        body: JSON.stringify({ codeFile: "bench-workflow.js" }),
      }),
    },
    {
      name: "experimental.workflow.stop",
      build: () => ({
        method: "POST",
        path: `/api/experimental/workflow/${fixture.workflowRunId}/stop`,
      }),
    },
    {
      name: "integration.list",
      build: () => ({ method: "GET", path: "/api/integration" }),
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

        if (res.status !== 200) throw new Error(`credential list after connectKey returned ${res.status}`)
        const parsed = decodeCredentialList(res.body)

        for (const entry of parsed.data) {
          if (entry.label.startsWith("bench-tmp-")) credentialCreated.push(entry.id)
        }
      },
    },
    {
      name: "credential.list",
      build: () => ({ method: "GET", path: "/api/credential" }),
    },
    {
      name: "credential.activate",
      build: () => ({
        method: "POST",
        path: `/api/credential/${fixture.credentialActivateId}/activate`,
      }),
    },
    {
      name: "credential.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/credential/${takeFrom(credentialCreated, "credential.remove")}`,
      }),
    },
    {
      name: "secret.list",
      build: () => ({ method: "GET", path: "/api/secret" }),
    },
    {
      name: "secret.get",
      build: () => ({ method: "GET", path: "/api/secret/bench-secret-1" }),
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
    },
    {
      name: "secret.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/secret/${takeFrom(secretCreated, "secret.remove")}`,
      }),
    },
    {
      name: "secret.readFile",
      build: () => ({
        method: "POST",
        path: "/api/secret/file/read",
        body: JSON.stringify({ path: fixture.sampleSecretFile }),
      }),
    },
    {
      name: "secret.writeFile",
      build: (_seq, slot) => ({
        method: "POST",
        path: "/api/secret/file/write",
        body: JSON.stringify({
          path: `${fixture.secretOutputPrefix}-${slot}.txt`,
          content: "TOKEN=<vibest-secret:bench-secret-1>\nMODE=bench\n",
        }),
      }),
    },
    {
      name: "issue.list",
      build: () => ({
        method: "GET",
        path: "/api/issue",
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "issue.get",
      build: () => ({
        method: "GET",
        path: `/api/issue/${fixture.issueId}`,
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "issue.create",
      build: (seq) => ({
        method: "POST",
        path: "/api/issue",
        headers: mutationProjectHeader,
        body: JSON.stringify({ title: `Bench issue ${seq}` }),
      }),
    },
    {
      name: "issue.update",
      build: () => ({
        method: "PATCH",
        path: `/api/issue/${fixture.issueId}`,
        headers: primaryProjectHeader,
        body: JSON.stringify({ status: "in_progress" }),
      }),
    },
    {
      name: "attention.list",
      build: () => ({
        method: "GET",
        path: "/api/attention",
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "attention.open",
      build: (seq) => ({
        method: "POST",
        path: "/api/attention",
        headers: mutationProjectHeader,
        body: JSON.stringify({ summary: `Bench attention ${seq}` }),
      }),
      afterCall: (_status, body) => {
        const parsed = decodeAttentionId(body)

        if (parsed.attentionId) attentionCreated.push(parsed.attentionId)
      },
    },
    {
      name: "attention.resolve",
      build: () => ({
        method: "POST",
        path: "/api/attention/resolve",
        headers: mutationProjectHeader,
        body: JSON.stringify({ attentionId: takeFrom(attentionCreated, "attention.resolve") }),
      }),
    },
    {
      name: "experimental.attention.ui",
      build: () => ({
        method: "GET",
        path: `/api/experimental/attention/${fixture.attentionUiId}/ui`,
        headers: primaryProjectHeader,
      }),
    },
    {
      name: "experimental.usage.list",
      build: () => ({ method: "GET", path: "/api/experimental/usage" }),
    },
    {
      name: "environment.list",
      build: () => ({ method: "GET", path: "/api/environment" }),
    },
    {
      name: "fs.read",
      build: () => ({
        method: "GET",
        path: `/api/fs/read?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&path=${encodeURIComponent("src/file-00.ts")}`,
      }),
    },
    {
      name: "fs.find",
      build: () => ({
        method: "GET",
        path: `/api/fs/find?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&query=file`,
      }),
    },
    {
      name: "web.open",
      build: () => ({
        method: "POST",
        path: "/api/web",
        body: JSON.stringify({ next: "/" }),
      }),
    },
  ]
}
