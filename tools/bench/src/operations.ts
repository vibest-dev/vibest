import fs from "node:fs/promises"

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

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`benchmark verification failed: ${message}`)
}

const parseJson = (op: string, body: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(body)
  expect(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed), `${op}: expected JSON object`)

  return parsed as Record<string, unknown>
}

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
      verify: (_s, body) => {
        const data = parseJson("server.ping", body)
        expect(typeof data.protocol === "number" && data.protocol > 0, "server.ping missing protocol")
      },
    },
    {
      name: "experimental.server.concurrency",
      build: () => ({ method: "GET", path: "/api/experimental/server/concurrency" }),
      verify: (_s, body) => {
        const data = parseJson("experimental.server.concurrency", body)
        expect(Array.isArray(data.problems) && Array.isArray(data.unsupported), "concurrency missing problems")
      },
    },
    {
      name: "experimental.server.requests",
      build: () => ({ method: "GET", path: "/api/experimental/server/requests" }),
      verify: (_s, body) => {
        const data = parseJson("experimental.server.requests", body)
        expect(Array.isArray(data.data), "requests missing data array")
      },
    },
    {
      name: "project.list",
      build: () => ({ method: "GET", path: "/api/project" }),
      verify: (_s, body) => {
        const data = parseJson("project.list", body)
        const list = data.data as ReadonlyArray<{
          readonly projectId: string
          readonly repositories: ReadonlyArray<{ readonly path: string; readonly identity: string | null }>
        }>
        expect(
          Array.isArray(list) && list.length === 18,
          `project.list expected 18 active projects, got ${list?.length}`,
        )
        const primary = list.find((p) => p.projectId === fixture.primaryProjectId)
        expect(primary !== undefined, "project.list missing primary project")
        expect(
          primary.repositories[0]?.identity === fixture.primaryRemoteIdentity,
          `project.list primary remote mismatch: ${JSON.stringify(primary.repositories)}`,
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
        const data = parseJson("project.locate", body)
        expect(data.projectId === fixture.primaryProjectId, `project.locate wrong projectId ${data.projectId}`)
        const repos = data.repositories as ReadonlyArray<{ readonly path: string; readonly identity: string | null }>
        expect(
          repos?.[0]?.path === fixture.primaryProjectDir && repos[0]?.identity === fixture.primaryRemoteIdentity,
          `project.locate bad repo: ${JSON.stringify(repos)}`,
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
        const data = parseJson("project.locate[worktree]", body)
        expect(data.projectId === fixture.primaryProjectId, `project.locate[worktree] wrong projectId`)
        const repos = data.repositories as ReadonlyArray<{ readonly path: string; readonly identity: string | null }>
        expect(
          repos?.[0]?.path === fixture.primaryProjectDir && repos[0]?.identity === fixture.primaryRemoteIdentity,
          `project.locate[worktree] bad repo: ${JSON.stringify(repos)}`,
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
        const data = parseJson("project.add", body)
        expect(data.projectId === fixture.primaryProjectId && data.archivedAt === null, "project.add bad answer")
        const repos = data.repositories as ReadonlyArray<{ readonly identity: string | null }>
        expect(repos?.[0]?.identity === fixture.primaryRemoteIdentity, "project.add wrong remote identity")
      },
    },
    {
      name: "project.current",
      build: () => ({
        method: "GET",
        path: "/api/project/current",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("project.current", body)
        expect(
          typeof data.directory === "string" && data.directory.includes(fixture.primaryProjectId),
          "project.current wrong directory",
        )
      },
    },
    {
      name: "project.search",
      build: () => ({
        method: "GET",
        path: "/api/project/current/search?query=architecture",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("project.search", body)
        const hits = data.data as ReadonlyArray<string>
        expect(Array.isArray(hits) && hits.length >= 10, `project.search expected >=10 hits, got ${hits?.length}`)
      },
    },
    {
      name: "session.list",
      build: () => ({ method: "GET", path: "/api/session?allProjects=true" }),
      verify: (_s, body) => {
        const data = parseJson("session.list", body)
        const rows = data.data as ReadonlyArray<{ readonly sessionId: string }>
        expect(
          Array.isArray(rows) && rows.length === 40,
          `session.list expected 40 active sessions, got ${rows?.length}`,
        )
      },
    },
    {
      name: "session.list[stopped]",
      build: () => ({ method: "GET", path: "/api/session?stopped=true&allProjects=true" }),
      verify: (_s, body) => {
        const data = parseJson("session.list[stopped]", body)
        const rows = data.data as ReadonlyArray<{ readonly sessionId: string }>
        const cursor = data.cursor as { readonly next?: unknown } | undefined
        expect(
          Array.isArray(rows) && rows.length === 50 && cursor?.next !== undefined,
          "session.list[stopped] bad page",
        )
      },
    },
    {
      name: "session.get",
      build: () => ({ method: "GET", path: `/api/session/${fixture.sessions.get}` }),
      verify: (_s, body) => {
        const data = parseJson("session.get", body)
        const session = data.session as { readonly sessionId: string } | undefined
        expect(session?.sessionId === fixture.sessions.get && "reply" in data, "session.get mismatch")
      },
    },
    {
      name: "session.status",
      build: () => ({
        method: "GET",
        path: "/api/session/status",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("session.status", body)
        const keys = Object.keys(data)
        expect(keys.length === 20, `session.status expected 20 sessions in primary project, got ${keys.length}`)
        const entry = data[fixture.sessions.get] as {
          readonly git?: { readonly type: string; readonly branch?: string }
        }
        expect(
          entry?.git?.type === "known" && entry.git.branch === "main",
          `session.status bad git: ${JSON.stringify(entry)}`,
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
      verify: (_s, body) => {
        const data = parseJson("session.send", body)
        expect(data.sessionId === fixture.sessions.sendTarget, "session.send wrong sessionId")
      },
      afterOperation: async () => {
        const res = await client.call({
          method: "GET",
          path: `/api/experimental/session/${fixture.sessions.sendTarget}/inbox`,
        })
        expect(res.status === 200, `inbox verify status ${res.status}`)
        const data = parseJson("session.send.verify", res.body)
        const items = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(items) && items.length > 0, "session.send did not enqueue inbox items")
      },
    },
    {
      name: "session.markSeen",
      build: () => ({
        method: "POST",
        path: `/api/session/${fixture.sessions.markSeen}/mark-seen`,
      }),
      verify: (_s, body) => {
        const data = parseJson("session.markSeen", body)
        expect(data.sessionId === fixture.sessions.markSeen, "session.markSeen mismatch")
      },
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
      verify: (_s, body) => {
        const data = parseJson("session.link", body)
        expect(Array.isArray(data.edges), "session.link missing edges")
      },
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
      verify: (_s, body) => {
        const data = parseJson("session.unlink", body)
        expect(Array.isArray(data.edges), "session.unlink missing edges")
      },
    },
    {
      name: "experimental.session.log",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.richLog}/log`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.log", body)
        const events = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(events) && events.length > 0, "session.log empty")
      },
    },
    {
      name: "experimental.session.message.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.transcript}/message`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.message.list", body)
        const messages = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(messages) && messages.length > 0, "session.message.list empty")
      },
    },
    {
      name: "experimental.session.inbox.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.inboxWait}/inbox`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.inbox.list", body)
        const items = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(items) && items.length >= 1, "session.inbox.list expected waiting item")
      },
    },
    {
      name: "experimental.session.permission.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.get}/permission`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.permission.list", body)
        expect(Array.isArray(data.data), "session.permission.list missing data")
      },
    },
    {
      name: "experimental.session.form.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.get}/form`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.form.list", body)
        expect(Array.isArray(data.data), "session.form.list missing data")
      },
    },
    {
      name: "experimental.session.contextUsage",
      build: () => ({
        method: "GET",
        path: `/api/experimental/session/${fixture.sessions.get}/context/usage`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.session.contextUsage", body)
        expect("data" in data, "session.contextUsage missing data key")
      },
    },
    {
      name: "inbox.take",
      build: () => ({
        method: "POST",
        path: "/api/inbox/take",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxEmpty};process=1` },
        body: JSON.stringify({}),
      }),
      verify: (status) => {
        expect(status === 204, `inbox.take expected 204 on empty inbox, got ${status}`)
      },
    },
    {
      name: "inbox.wait",
      build: () => ({
        method: "POST",
        path: "/api/inbox/wait",
        headers: { [SESSION_HEADER]: `${fixture.sessions.inboxWait};process=1` },
      }),
      verify: (_s, body) => {
        const data = parseJson("inbox.wait", body)
        expect(data.ready === true, `inbox.wait expected ready=true, got ${body}`)
      },
    },
    {
      name: "hook.ready",
      build: () => ({
        method: "POST",
        path: "/api/hook/claude/ready",
        headers: hookSessionHeader,
        body: JSON.stringify({ harnessSessionId: "bench-hook-conv" }),
      }),
      verify: (status) => {
        expect(status === 204 || status === 200, `hook.ready unexpected status ${status}`)
      },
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
      verify: (status) => {
        expect(status === 204 || status === 200, `hook.prompt unexpected status ${status}`)
      },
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
      verify: (status) => {
        expect(status === 204 || status === 200, `hook.executionEnd unexpected status ${status}`)
      },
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
      verify: (status) => {
        expect(status === 204 || status === 200, `hook.guard unexpected status ${status}`)
      },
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
      verify: (status) => {
        expect(status === 204 || status === 200, `hook.request unexpected status ${status}`)
      },
    },
    {
      name: "worktree.list",
      build: () => ({ method: "GET", path: "/api/worktree" }),
      verify: (_s, body) => {
        const data = parseJson("worktree.list", body)
        const projects = data.data as ReadonlyArray<{
          readonly projectId: string
          readonly worktrees: ReadonlyArray<{ readonly path: string }>
        }>
        const primary = projects?.find((p) => p.projectId === fixture.primaryProjectId)
        expect(
          primary !== undefined && primary.worktrees.length === fixture.managedWorktrees.length,
          `worktree.list expected ${fixture.managedWorktrees.length} managed worktrees, got ${JSON.stringify(primary)}`,
        )
      },
    },
    {
      name: "agent.list",
      build: () => ({ method: "GET", path: "/api/agent" }),
      verify: (_s, body) => {
        const data = parseJson("agent.list", body)
        const agents = data.data as ReadonlyArray<{ readonly agentId: string }>
        expect(
          agents?.some((a) => a.agentId === "general"),
          "agent.list missing general",
        )
      },
    },
    {
      name: "experimental.agent.outdated",
      build: () => ({ method: "GET", path: "/api/experimental/agent/outdated" }),
      verify: (_s, body) => {
        const data = parseJson("experimental.agent.outdated", body)
        expect(Array.isArray(data.data), "agent.outdated missing data")
      },
    },
    {
      name: "harness.list",
      build: () => ({ method: "GET", path: "/api/harness" }),
      verify: (_s, body) => {
        const data = parseJson("harness.list", body)
        const harnesses = data.data as ReadonlyArray<{ readonly harnessId: string }>
        expect(
          harnesses?.some((h) => h.harnessId === "claude"),
          "harness.list missing claude",
        )
      },
    },
    {
      name: "harness.get",
      build: () => ({ method: "GET", path: "/api/harness/claude" }),
      verify: (_s, body) => {
        const data = parseJson("harness.get", body)
        expect(data.harnessId === "claude", "harness.get mismatch")
      },
    },
    {
      name: "plugin.list",
      build: () => ({ method: "GET", path: "/api/plugin" }),
      verify: (_s, body) => {
        const data = parseJson("plugin.list", body)
        expect(Array.isArray(data.data) && data.data.length > 0, "plugin.list empty")
      },
    },
    {
      name: "mcp.list",
      build: () => ({ method: "GET", path: "/api/mcp" }),
      verify: (_s, body) => {
        const data = parseJson("mcp.list", body)
        expect(Array.isArray(data.data), "mcp.list missing data")
      },
    },
    {
      name: "mcp.tools",
      build: () => ({ method: "GET", path: "/api/mcp/tool" }),
      verify: (_s, body) => {
        const data = parseJson("mcp.tools", body)
        expect(Array.isArray(data.data), "mcp.tools missing data")
      },
    },
    {
      name: "mcp.search",
      build: () => ({ method: "GET", path: "/api/mcp/tool/search?query=test" }),
      verify: (_s, body) => {
        const data = parseJson("mcp.search", body)
        expect(Array.isArray(data.data), "mcp.search missing data")
      },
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
      verify: (_s, body, seq) => {
        const data = parseJson("mcp.add", body)
        expect(data.name === `bench-mcp-${seq}`, `mcp.add wrong name ${data.name}`)
      },
    },
    {
      name: "mcp.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/mcp/server/${takeFrom(mcpCreated, "mcp.remove")}`,
      }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/mcp" })
        expect(res.status === 200, "mcp.list after remove failed")
        const data = parseJson("mcp.remove.verify", res.body)
        const items = data.data as ReadonlyArray<{ readonly name: string }>
        expect(items.filter((i) => i.name.startsWith("bench-mcp-")).length === 0, "mcp.remove left servers behind")
      },
    },
    {
      name: "experimental.codemode.declarations",
      build: () => ({ method: "GET", path: "/api/experimental/codemode/declarations" }),
      verify: (_s, body) => {
        const data = parseJson("experimental.codemode.declarations", body)
        expect(typeof data.declarations === "string" && data.declarations.length > 100, "codemode.declarations empty")
      },
    },
    {
      name: "experimental.codemode.execute",
      build: () => ({
        method: "POST",
        path: "/api/experimental/codemode/execute",
        body: JSON.stringify({ code: "return 1 + 1" }),
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.codemode.execute", body)
        expect(data.outcome === "succeeded" && data.value === 2, `codemode.execute expected value=2, got ${body}`)
      },
    },
    {
      name: "automation.list",
      build: () => ({ method: "GET", path: "/api/automation" }),
      verify: (_s, body) => {
        const data = parseJson("automation.list", body)
        const list = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(list) && list.length === 20, `automation.list expected 20, got ${list?.length}`)
      },
    },
    {
      name: "automation.get",
      build: () => ({ method: "GET", path: `/api/automation/${fixture.automationGetId}` }),
      verify: (_s, body) => {
        const data = parseJson("automation.get", body)
        expect(data.automationId === fixture.automationGetId, "automation.get mismatch")
      },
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
      verify: (_s, body) => {
        const data = parseJson("automation.create", body)
        expect(typeof data.automationId === "string", "automation.create missing automationId")
        automationCreated.push(data.automationId as string)
      },
    },
    {
      name: "automation.update",
      build: () => ({
        method: "PATCH",
        path: `/api/automation/${fixture.automationUpdateId}`,
        body: JSON.stringify({ trigger: { type: "every", every: "24 hours" } }),
      }),
      verify: (_s, body) => {
        const data = parseJson("automation.update", body)
        expect(data.automationId === fixture.automationUpdateId, "automation.update mismatch")
      },
    },
    {
      name: "automation.pause",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationUpdateId}/pause`,
      }),
      verify: (_s, body) => {
        const data = parseJson("automation.pause", body)
        expect(data.status === "paused", `automation.pause expected paused, got ${data.status}`)
      },
    },
    {
      name: "automation.resume",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationUpdateId}/resume`,
      }),
      verify: (_s, body) => {
        const data = parseJson("automation.resume", body)
        expect(data.status === "active", `automation.resume expected active, got ${data.status}`)
      },
    },
    {
      name: "automation.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/automation/${takeFrom(automationCreated, "automation.remove")}`,
      }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/automation" })
        const data = parseJson("automation.remove.verify", res.body)
        const items = data.data as ReadonlyArray<{ readonly name: string }>
        expect(items.filter((a) => a.name.startsWith("bench-tmp-")).length === 0, "automation.remove left rows")
      },
    },
    {
      name: "automation.runNow",
      build: () => ({
        method: "POST",
        path: `/api/automation/${fixture.automationRunNowId}/run-now`,
      }),
      verify: (_s, body) => {
        const data = parseJson("automation.runNow", body)
        expect(data.automationId === fixture.automationRunNowId, "automation.runNow mismatch")
      },
    },
    {
      name: "experimental.workflow.list",
      build: () => ({
        method: "GET",
        path: `/api/experimental/workflow?sessionId=${encodeURIComponent(fixture.sessions.workflowCreator)}`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.workflow.list", body)
        const runs = data.data as ReadonlyArray<{ readonly workflowRunId: string }>
        expect(
          runs?.some((r) => r.workflowRunId === fixture.workflowRunId),
          "workflow.list missing seeded run",
        )
      },
    },
    {
      name: "experimental.workflow.get",
      build: () => ({
        method: "GET",
        path: `/api/experimental/workflow/${fixture.workflowRunId}`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.workflow.get", body)
        expect(data.workflowRunId === fixture.workflowRunId && data.status === "completed", "workflow.get mismatch")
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
      verify: (_s, body) => {
        const data = parseJson("experimental.workflow.run", body)
        expect(typeof data.workflowRunId === "string" && data.status === "running", "workflow.run bad answer")
      },
    },
    {
      name: "experimental.workflow.stop",
      build: () => ({
        method: "POST",
        path: `/api/experimental/workflow/${fixture.workflowRunId}/stop`,
      }),
      verify: (_s, body) => {
        const data = parseJson("experimental.workflow.stop", body)
        expect(data.workflowRunId === fixture.workflowRunId, "workflow.stop mismatch")
      },
    },
    {
      name: "integration.list",
      build: () => ({ method: "GET", path: "/api/integration" }),
      verify: (_s, body) => {
        const data = parseJson("integration.list", body)
        expect(Array.isArray(data.data) && data.data.length > 0, "integration.list empty")
      },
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
        expect(res.status === 200, `credential list after connectKey returned ${res.status}`)
        const data = parseJson("integration.connectKey.verify", res.body)
        const items = data.data as ReadonlyArray<{ readonly id: string; readonly label: string }>

        for (const entry of items) {
          if (entry.label.startsWith("bench-tmp-")) credentialCreated.push(entry.id)
        }

        expect(credentialCreated.length > 0, "integration.connectKey persisted no credentials")
      },
    },
    {
      name: "credential.list",
      build: () => ({ method: "GET", path: "/api/credential" }),
      verify: (_s, body) => {
        const data = parseJson("credential.list", body)
        const items = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(items) && items.length >= 2, "credential.list expected seeded credentials")
      },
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
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/credential" })
        const data = parseJson("credential.remove.verify", res.body)
        const items = data.data as ReadonlyArray<{ readonly label: string }>
        expect(items.filter((i) => i.label.startsWith("bench-tmp-")).length === 0, "credential.remove left rows")
      },
    },
    {
      name: "secret.list",
      build: () => ({ method: "GET", path: "/api/secret" }),
      verify: (_s, body) => {
        const data = parseJson("secret.list", body)
        const items = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(items) && items.length >= 5, "secret.list expected >=5 secrets")
      },
    },
    {
      name: "secret.get",
      build: () => ({ method: "GET", path: "/api/secret/bench-secret-1" }),
      verify: (_s, body) => {
        const data = parseJson("secret.get", body)
        expect(data.name === "bench-secret-1", "secret.get mismatch")
      },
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
      verify: (status) => {
        expect(status === 204, `secret.set expected 204, got ${status}`)
      },
    },
    {
      name: "secret.remove",
      build: () => ({
        method: "DELETE",
        path: `/api/secret/${takeFrom(secretCreated, "secret.remove")}`,
      }),
      afterOperation: async () => {
        const res = await client.call({ method: "GET", path: "/api/secret" })
        const data = parseJson("secret.remove.verify", res.body)
        const items = data.data as ReadonlyArray<{ readonly name: string }>
        expect(items.filter((s) => s.name.startsWith("bench-tmp-")).length === 0, "secret.remove left secrets")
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
        const data = parseJson("secret.readFile", body)
        const content = data.content as string
        expect(
          typeof content === "string" &&
            content.includes("<vibest-secret:bench-secret-1>") &&
            !content.includes("bench-secret-value-0001"),
          "secret.readFile failed to redact secret",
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
        expect(written.includes("TOKEN=bench-secret-value-0001"), "secret.writeFile did not expand secret on disk")
      },
    },
    {
      name: "issue.list",
      build: () => ({
        method: "GET",
        path: "/api/issue",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("issue.list", body)
        const list = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(list) && list.length > 0, "issue.list empty")
      },
    },
    {
      name: "issue.get",
      build: () => ({
        method: "GET",
        path: `/api/issue/${fixture.issueId}`,
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("issue.get", body)
        const issue = data.issue as { readonly issueId: string } | undefined
        expect(issue?.issueId === fixture.issueId && Array.isArray(data.sessions), "issue.get mismatch")
      },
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
        const data = parseJson("issue.create", body)
        expect(typeof data.issueId === "string", "issue.create missing issueId")
        lastCreatedIssueId = data.issueId as string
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
        const data = parseJson("issue.update", body)
        expect(data.issueId === fixture.issueId && data.status === "in_progress", "issue.update mismatch")
      },
    },
    {
      name: "attention.list",
      build: () => ({
        method: "GET",
        path: "/api/attention",
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        const data = parseJson("attention.list", body)
        const list = data.data as ReadonlyArray<unknown>
        expect(Array.isArray(list) && list.length > 0, "attention.list empty")
      },
    },
    {
      name: "attention.open",
      build: (seq) => ({
        method: "POST",
        path: "/api/attention",
        headers: mutationProjectHeader,
        body: JSON.stringify({ summary: `Bench attention ${seq}` }),
      }),
      verify: (_s, body) => {
        const data = parseJson("attention.open", body)
        expect(typeof data.attentionId === "string", "attention.open missing attentionId")
        attentionCreated.push(data.attentionId as string)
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
      verify: (_s, body) => {
        const data = parseJson("attention.resolve", body)
        const items = data.data as ReadonlyArray<{ readonly resolvedAt?: number | null }>
        expect(typeof items?.[0]?.resolvedAt === "number", `attention.resolve expected resolvedAt, got ${body}`)
      },
    },
    {
      name: "experimental.attention.ui",
      build: () => ({
        method: "GET",
        path: `/api/experimental/attention/${fixture.attentionUiId}/ui`,
        headers: primaryProjectHeader,
      }),
      verify: (_s, body) => {
        expect(body.includes("Approve release?"), "attention.ui missing compiled text")
      },
    },
    {
      name: "experimental.usage.list",
      build: () => ({ method: "GET", path: "/api/experimental/usage" }),
      verify: (_s, body) => {
        const data = parseJson("experimental.usage.list", body)
        expect(Array.isArray(data.data), "usage.list missing data")
      },
    },
    {
      name: "environment.list",
      build: () => ({ method: "GET", path: "/api/environment" }),
      verify: (_s, body) => {
        const data = parseJson("environment.list", body)
        expect(Array.isArray(data.data), "environment.list missing data")
      },
    },
    {
      name: "fs.read",
      build: () => ({
        method: "GET",
        path: `/api/fs/read?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&path=${encodeURIComponent("src/file-00.ts")}`,
      }),
      verify: (_s, body) => {
        expect(body.includes("MODULE_0"), "fs.read missing file content")
      },
    },
    {
      name: "fs.find",
      build: () => ({
        method: "GET",
        path: `/api/fs/find?location[project]=${encodeURIComponent(fixture.primaryProjectId)}&query=file`,
      }),
      verify: (_s, body) => {
        const data = parseJson("fs.find", body)
        const hits = data.data as ReadonlyArray<string>
        expect(Array.isArray(hits) && hits.length >= 40, `fs.find expected >=40 matches, got ${hits?.length}`)
      },
    },
    {
      name: "web.open",
      build: () => ({
        method: "POST",
        path: "/api/web",
        body: JSON.stringify({ next: "/" }),
      }),
      verify: (_s, body) => {
        const data = parseJson("web.open", body)
        expect(typeof data.url === "string" && data.url.startsWith("http"), "web.open missing url")
      },
    },
  ]
}
