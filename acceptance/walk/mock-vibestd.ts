import fs from "node:fs"
import path from "node:path"

const ENV_ID = "00000000-0000-4000-8000-000000000001"
const PRJ_VIBEST = "prj_000000000001FixtureFixture"
const PRJ_NOTEBOOK = "prj_000000000002FixtureFixture"
const PRJ_WEBSITE = "prj_000000000003FixtureFixture"
const PRJ_DOCS = "prj_000000000004FixtureFixture"

export const SES_CHOSEN = "ses_000000000001FixtureFixture"

const now = Date.now()
const min = 60_000

const repoDir = (name: string) => `/tmp/see-through-repos/${name}`

const projects = [
  {
    projectId: PRJ_VIBEST,
    directory: repoDir("vibest"),
    archivedAt: null,
    repositories: [{ path: repoDir("vibest"), identity: "github.com/acme/vibest" }],
  },
  {
    projectId: PRJ_NOTEBOOK,
    directory: repoDir("notebook"),
    archivedAt: null,
    repositories: [{ path: repoDir("notebook"), identity: "github.com/acme/notebook" }],
  },
  {
    projectId: PRJ_WEBSITE,
    directory: repoDir("website"),
    archivedAt: null,
    repositories: [{ path: repoDir("website"), identity: "github.com/acme/website" }],
  },
  {
    projectId: PRJ_DOCS,
    directory: repoDir("docs"),
    archivedAt: null,
    repositories: [{ path: repoDir("docs"), identity: "github.com/acme/docs" }],
  },
]

const session = (
  id: string,
  projectId: string,
  title: string,
  harness: string,
  address: string,
  ageMins: number,
  model: string | null = null,
) => ({
  environmentId: ENV_ID,
  sessionId: id,
  projectId,
  parentSessionId: null,
  title,
  agent: "general",
  harness,
  provider: null,
  model,
  runtime: "hc",
  directory: repoDir("vibest"),
  terminal: { runtime: "hc", target: { address } },
  to: [],
  task: null,
  execution: null,
  state: "running",
  createdAt: now - (ageMins + 45) * min,
  activeAt: now - ageMins * min,
})

const sessions = [
  session(SES_CHOSEN, PRJ_VIBEST, "Desktop layout", "claude", "t1", 1, "claude-opus-5-6"),
  session("ses_000000000002FixtureFixture", PRJ_VIBEST, "Review changes", "grok", "t2", 3),
  session("ses_000000000003FixtureFixture", PRJ_VIBEST, "Fix contrast check", "pi", "t3", 8),
  session("ses_000000000004FixtureFixture", PRJ_VIBEST, "Wait on runner", "codex", "t4", 12),
  session("ses_000000000005FixtureFixture", PRJ_NOTEBOOK, "Draft release notes", "gemini", "t5", 6),
  session("ses_000000000006FixtureFixture", PRJ_WEBSITE, "Improve home page", "pi", "t6", 4),
  session("ses_000000000007FixtureFixture", PRJ_WEBSITE, "Review links", "codex", "t7", 9),
  session("ses_000000000008FixtureFixture", PRJ_WEBSITE, "Update docs theme", "claude", "t8", 20),
  session("ses_000000000009FixtureFixture", PRJ_DOCS, "Refresh install guide", "pi", "t9", 30),
]

const gitKnown = (branch: string, saved = true) => ({
  type: "known",
  branch,
  pushed: saved,
  saved,
  why: "",
})

const statuses = {
  [SES_CHOSEN]: { environmentId: ENV_ID, sessionId: SES_CHOSEN, status: "working", git: gitKnown("feat/see-through") },
  ses_000000000002FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000002FixtureFixture",
    status: "working",
    git: gitKnown("main"),
  },
  ses_000000000003FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000003FixtureFixture",
    status: "done",
    git: gitKnown("main"),
  },
  ses_000000000004FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000004FixtureFixture",
    status: "blocked",
    git: gitKnown("main"),
  },
  ses_000000000005FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000005FixtureFixture",
    status: "done",
    git: gitKnown("main"),
  },
  ses_000000000006FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000006FixtureFixture",
    status: "blocked",
    git: gitKnown("main"),
  },
  ses_000000000007FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000007FixtureFixture",
    status: "working",
    git: gitKnown("main"),
  },
  ses_000000000008FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000008FixtureFixture",
    status: "idle",
    git: gitKnown("main"),
  },
  ses_000000000009FixtureFixture: {
    environmentId: ENV_ID,
    sessionId: "ses_000000000009FixtureFixture",
    status: "idle",
    git: gitKnown("main"),
  },
}

const harnesses = [
  {
    harnessId: "claude",
    binary: "claude",
    status: { type: "available" },
    listing: { type: "pending" },
    switchModel: "default",
  },
  {
    harnessId: "pi",
    binary: "pi",
    status: { type: "available" },
    listing: { type: "pending" },
  },
]

const attention = [
  {
    attentionId: "att_000000000001FixtureFixture",
    projectId: PRJ_WEBSITE,
    sessionId: "ses_000000000006FixtureFixture",
    issueId: null,
    summary: "Check sidebar translucency on bright wallpaper",
    ui: null,
    createdAt: now - 5 * min,
    updatedAt: now - 5 * min,
    resolvedAt: null,
  },
]

const chosenMessages = {
  data: [
    {
      id: "c41:5020",
      role: "assistant",
      metadata: { harness: "claude", time: now - 15_000, executionId: 5 },
      parts: [
        {
          type: "text",
          text: "I moved the frame opacity into the `sidebar` theme colour so light and dark themes share the same rule.",
        },
        {
          type: "dynamic-tool",
          toolName: "Read",
          toolCallId: "toolu_03",
          input: { path: "packages/desktop/apps/desktop/src/shell/view.rs" },
          state: "output-available",
          output: null,
          callProviderMetadata: {
            vibest: {
              ref: "c41:5020",
              size: 340,
              title: "packages/desktop/apps/desktop/src/shell/view.rs",
              kind: "read",
              startedAt: now - 28_000,
              endedAt: now - 26_000,
            },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "Edit",
          toolCallId: "toolu_04",
          input: { path: "DESIGN.md" },
          state: "output-available",
          output: null,
          callProviderMetadata: {
            vibest: {
              ref: "c41:5040",
              size: 180,
              title: "DESIGN.md",
              kind: "edit",
              startedAt: now - 25_000,
              endedAt: now - 23_000,
            },
          },
        },
      ],
    },
    {
      id: "c41:4096",
      role: "user",
      metadata: {
        harness: "claude",
        time: now - 40_000,
        executionId: 5,
        delivered: [{ messageId: 8, text: "Make the sidebar translucency follow the theme sidebar colour alpha." }],
      },
      parts: [{ type: "text", text: "Make the sidebar translucency follow the theme sidebar colour alpha." }],
    },
    {
      id: "idle:4",
      role: "system",
      metadata: { harness: "claude", time: now - 120_000, executionId: 4 },
      parts: [
        {
          type: "data-vibest-idle",
          data: {
            outcome: "completed",
            allocatedAt: now - 180_000,
            endedAt: now - 120_000,
            files: [{ path: "packages/desktop/apps/desktop/src/shell/view.rs", added: 8, removed: 9 }],
            commands: { total: 1, failed: 0 },
          },
        },
      ],
    },
    {
      id: "c41:612",
      role: "assistant",
      metadata: { harness: "claude", time: now - 130_000, executionId: 4 },
      parts: [
        {
          type: "text",
          text: "Checked all consumers of `Palette::sidebar`. Solid elements such as the floating drawer, pane quiet ground, and tile rings strip the alpha so nothing bleeds through them.",
        },
      ],
    },
    {
      id: "c41:0",
      role: "user",
      metadata: {
        harness: "claude",
        time: now - 180_000,
        executionId: 4,
        delivered: [{ messageId: 7, text: "Audit every place that reads the sidebar background colour." }],
      },
      parts: [{ type: "text", text: "Audit every place that reads the sidebar background colour." }],
    },
  ],
  cursor: { previous: "newer:c41:4096", next: null },
}

const claudeModels = {
  data: [
    {
      modelId: "claude-opus-5-6",
      name: "Opus 5.6",
      default: true,
      variants: [{ id: "low" }, { id: "medium" }, { id: "high" }],
    },
  ],
  cursor: {},
}

export const startMockVibestd = (vibestHome: string, repoRoot: string, logPath: string) => {
  const pkg: { version: string } = JSON.parse(fs.readFileSync(path.join(repoRoot, "packages/cli/package.json"), "utf8"))

  const sockPath = path.join(vibestHome, "vibest.sock")
  fs.rmSync(sockPath, { force: true })

  const empty = () => ({ data: [], cursor: {} })

  const json = <T>(body: T) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })

  const server = Bun.serve({
    unix: sockPath,
    idleTimeout: 255,
    fetch(req) {
      const url = new URL(req.url)
      const pathname = url.pathname
      fs.appendFileSync(logPath, `${req.method} ${pathname}${url.search}\n`)

      if (pathname === "/api/event") {
        const isAll = !url.searchParams.has("sessionId")
        const encoder = new TextEncoder()
        let timer: ReturnType<typeof setInterval> | undefined

        const stream = new ReadableStream({
          start(controller) {
            if (isAll) {
              const event = {
                type: "server.connected",
                data: { stream: "s1" },
                eventId: "evt_000000000001FixtureFixture",
                createdAt: now,
                environmentId: ENV_ID,
              }

              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
            } else {
              controller.enqueue(encoder.encode(": keepalive\n\n"))
            }

            timer = setInterval(() => {
              try {
                controller.enqueue(encoder.encode(": keepalive\n\n"))
              } catch {
                if (timer) clearInterval(timer)
              }
            }, 15_000)
          },
          cancel() {
            if (timer) clearInterval(timer)
          },
        })

        return new Response(stream, {
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
          },
        })
      }

      if (pathname === "/api/server/ping") return json({ version: pkg.version, kind: "laptop" })

      if (pathname === "/api/environment") return json({ environmentId: ENV_ID, data: [], guests: [], cursor: {} })

      if (pathname === "/api/project") return json({ data: projects, cursor: {} })

      if (pathname === "/api/session") {
        if (url.searchParams.get("stopped") === "true") return json(empty())

        return json({ data: sessions, cursor: {} })
      }

      if (pathname === "/api/session/status") return json(statuses)

      if (pathname === "/api/harness") return json({ data: harnesses, cursor: {} })

      if (pathname === "/api/harness/claude/model") return json(claudeModels)

      if (pathname === "/api/attention") return json({ data: attention, cursor: {} })

      if (pathname === `/api/experimental/session/${SES_CHOSEN}/message`) return json(chosenMessages)

      if (pathname === `/api/experimental/session/${SES_CHOSEN}/context/usage`) {
        return json({ data: { window: { measured: 84_300, limit: 200_000 } } })
      }

      return json(empty())
    },
  })

  return server
}
