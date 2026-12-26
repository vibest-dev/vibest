import fs from "node:fs/promises"
import path from "node:path"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { AttentionStore } from "@vibest/core/attention/store"
import { AutomationStore } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { Database, SQL_NAMES } from "@vibest/core/database/database"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { WorkflowStore } from "@vibest/core/workflow"
import { Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

export const BENCH_IDENTITY = Schema.decodeUnknownSync(Identity.IdentityFile)({
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "bench",
  machine_id: null,
})

const PROJECT_COUNT = 20
const ARCHIVED_PROJECT_COUNT = 2
const ACTIVE_SESSION_COUNT = 40
const TOTAL_SESSION_COUNT = 3_000
const TARGET_MESSAGE_COUNT = 14_000
const ISSUE_COUNT = 700
const AUTOMATION_COUNT = 20
const OPEN_ATTENTION_COUNT = 30
const RESOLVED_ATTENTION_COUNT = 50
const BENCH_RUNTIME = "bench"
const BENCH_HARNESS = "claude"

export interface BenchFixture {
  readonly identityId: string
  readonly primaryProjectId: string
  readonly primaryProjectDir: string
  readonly primaryWorktreeDir: string
  readonly primaryRemoteIdentity: string
  readonly managedWorktrees: ReadonlyArray<string>
  readonly mutationProjectId: string
  readonly mutationProjectDir: string
  readonly sampleSecretFile: string
  readonly sessions: {
    readonly get: string
    readonly richLog: string
    readonly transcript: string
    readonly sendTarget: string
    readonly markSeen: string
    readonly linkFrom: string
    readonly linkTo: string
    readonly unlinkTo: string
    readonly inboxEmpty: string
    readonly inboxWait: string
    readonly hook: string
    readonly workflowCreator: string
  }
  readonly issueId: string
  readonly attentionUiId: string
  readonly automationGetId: string
  readonly automationUpdateId: string
  readonly automationRunNowId: string
  readonly workflowRunId: string
  credentialActivateId: string
  readonly counts: {
    readonly projects: number
    readonly sessions: number
    readonly activeSessions: number
    readonly messages: number
    readonly issues: number
    readonly automations: number
    readonly attention: number
    readonly events: number
  }
}

interface CatalogModel {
  readonly id: string
  readonly type: "decision" | "chat"
  readonly name: string
  readonly api: {
    readonly openai: {
      readonly base_url: string
      readonly sdk: { readonly opencodeai: string }
    }
  }
  readonly recommended_api: "openai"
}

interface CatalogProvider {
  readonly id: string
  readonly name: string
  readonly env: ReadonlyArray<string>
  readonly models: Readonly<Record<string, CatalogModel>>
}

const mulberry32 = (seed: number) => {
  let a = seed >>> 0

  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <A>(rng: () => number, items: ReadonlyArray<A>): A => items[Math.floor(rng() * items.length)]!

const SENTENCES = [
  "Checked the architecture notes and verified the query plan for session listing.",
  "Updated the event handler pipeline and confirmed all projection tables stay consistent.",
  "Reviewed the automation schedule edge cases and wrote regression coverage.",
  "Investigated memory retention after quiet windows across background fibers.",
  "Traced inbox delivery ordering between parent and child agent sessions.",
  "Verified secret placeholder redaction before persisting tool output artifacts.",
]

const makeParagraph = (rng: () => number, count: number) =>
  Array.from({ length: count }, () => pick(rng, SENTENCES)).join(" ")

const activeHarnessSessionId = (index: number) => {
  if (index === 2) return "bench-transcript-1"

  if (index === 10) return "bench-hook-conv"

  return `conv-active-${index}`
}

const writeModelsCatalog = async (vibestHome: string, now: number) => {
  const providers: Record<string, CatalogProvider> = {}

  const baseProviders = [
    ["openai", "OpenAI", ["OPENAI_API_KEY"]],
    ["anthropic", "Anthropic", ["ANTHROPIC_API_KEY"]],
    ["google", "Google", ["GOOGLE_GENERATIVE_AI_KEY"]],
    ["openrouter", "OpenRouter", ["OPENROUTER_API_KEY"]],
    ["xai", "xAI", ["XAI_API_KEY"]],
    ["mistral", "Mistral", ["MISTRAL_API_KEY"]],
    ["groq", "Groq", ["GROQ_API_KEY"]],
    ["deepinfra", "DeepInfra", ["DEEPINFRA_API_KEY"]],
    ["together", "Together", ["TOGETHER_API_KEY"]],
    ["fireworks", "Fireworks", ["FIREWORKS_API_KEY"]],
  ] as const

  for (let i = 0; i < 50; i++) {
    const preset = baseProviders[i]
    const id = preset ? preset[0] : `provider-${String(i).padStart(2, "0")}`
    const name = preset ? preset[1] : `Provider ${String(i).padStart(2, "0")}`
    const env = preset ? [...preset[2]] : [`PROVIDER_${i}_API_KEY`]
    const models: Record<string, CatalogModel> = {}

    for (let m = 0; m < 8; m++) {
      const modelId = `${id}-model-${m}`
      models[modelId] = {
        id: modelId,
        type: m === 0 ? "decision" : "chat",
        name: `${name} Model ${m}`,
        api: {
          openai: {
            base_url: `https://api.${id}.invalid/v1`,
            sdk: { opencodeai: "@ai-sdk/openai-compatible" },
          },
        },
        recommended_api: "openai",
      }
    }

    providers[id] = { id, name, env, models }
  }

  const cacheDir = path.join(vibestHome, "cache")
  await fs.mkdir(cacheDir, { recursive: true })
  await fs.writeFile(
    path.join(cacheDir, "models-dev.json"),
    JSON.stringify({
      updatedAt: now + 86_400_000,
      etag: '"bench-etag-1"',
      body: JSON.stringify(providers),
    }),
  )
}

const writeClaudeTranscript = async (homeDir: string, directory: string, harnessSessionId: string) => {
  const encoded = directory.replace(/[^a-zA-Z0-9]/g, "-")
  const dir = path.join(homeDir, ".claude", "projects", encoded)
  await fs.mkdir(dir, { recursive: true })
  const lines: Array<string> = []
  let parentUuid: string | null = null
  const baseTime = Date.UTC(2026, 11, 20, 10, 0, 0)

  for (let turn = 0; turn < 60; turn++) {
    const userUuid = `u-${turn}`
    const assistantUuid = `a-${turn}`
    const toolUuid = `t-${turn}`
    const replyUuid = `r-${turn}`
    const ts = (offset: number) => new Date(baseTime + (turn * 4 + offset) * 1000).toISOString()

    lines.push(
      JSON.stringify({
        type: "user",
        uuid: userUuid,
        parentUuid,
        timestamp: ts(0),
        message: {
          id: `msg-u-${turn}`,
          content: `Turn ${turn}: inspect packages/server/src/listing.ts and check query ${turn} latency.`,
        },
      }),
    )

    lines.push(
      JSON.stringify({
        type: "assistant",
        uuid: assistantUuid,
        parentUuid: userUuid,
        timestamp: ts(1),
        message: {
          id: `msg-a-${turn}`,
          content: [
            {
              type: "thinking",
              thinking: `Analyzing turn ${turn} query path and verifying index usage on session table.`,
            },
            {
              type: "tool_use",
              id: `call-${turn}`,
              name: "Read",
              input: { file_path: `${directory}/src/file-${String(turn % 40).padStart(2, "0")}.ts` },
            },
          ],
        },
      }),
    )

    lines.push(
      JSON.stringify({
        type: "user",
        uuid: toolUuid,
        parentUuid: assistantUuid,
        timestamp: ts(2),
        message: {
          id: `msg-t-${turn}`,
          content: [
            {
              type: "tool_result",
              tool_use_id: `call-${turn}`,
              content: `export const item${turn} = ${turn}\n`.repeat(8),
            },
          ],
        },
      }),
    )

    lines.push(
      JSON.stringify({
        type: "assistant",
        uuid: replyUuid,
        parentUuid: toolUuid,
        timestamp: ts(3),
        message: {
          id: `msg-r-${turn}`,
          content: [
            {
              type: "text",
              text: `Completed turn ${turn}. Verified file contents, pagination bounds, and projection rows.`,
            },
          ],
        },
      }),
    )

    parentUuid = replyUuid
  }

  await fs.writeFile(path.join(dir, `${harnessSessionId}.jsonl`), `${lines.join("\n")}\n`)
}

const seedProjectFiles = async (
  projectsRoot: string,
  vibestHome: string,
  primaryProjectId: string,
  workflowCreatorId: string,
) => {
  const primaryDir = path.join(projectsRoot, "p00")
  const srcDir = path.join(primaryDir, "src")
  await fs.mkdir(srcDir, { recursive: true })

  for (let i = 0; i < 40; i++) {
    const file = path.join(srcDir, `file-${String(i).padStart(2, "0")}.ts`)
    const body = `export const MODULE_${i} = {\n  name: "module-${i}",\n  lines: ${i + 10},\n  note: "architecture benchmark sample file ${i}",\n}\n`
    await fs.writeFile(file, body.repeat(4))
  }

  const projectFolder = path.join(vibestHome, "projects", primaryProjectId)
  const memoryDir = path.join(projectFolder, "memory")
  const artifactsDir = path.join(projectFolder, "artifacts")
  const codemodeDir = path.join(projectFolder, "codemode")
  const sessionCodemodeDir = path.join(projectFolder, "sessions", workflowCreatorId, "codemode")

  await Promise.all([
    fs.mkdir(memoryDir, { recursive: true }),
    fs.mkdir(artifactsDir, { recursive: true }),
    fs.mkdir(codemodeDir, { recursive: true }),
    fs.mkdir(sessionCodemodeDir, { recursive: true }),
  ])

  await fs.writeFile(path.join(projectFolder, "notes.md"), "# Bench Project\n\nArchitecture notes for benchmark.\n")
  await fs.writeFile(path.join(projectFolder, "preferences.md"), "- Keep measurements repeatable.\n")

  for (let i = 0; i < 10; i++) {
    await fs.writeFile(
      path.join(memoryDir, `mem-${String(i).padStart(2, "0")}.md`),
      `# Memory ${i}\n\nArchitecture decision ${i}: keep SQLite projections indexed and bounded.\nDetails for topic ${i}.\n`,
    )
  }

  for (let i = 0; i < 5; i++) {
    await fs.writeFile(
      path.join(artifactsDir, `art-${String(i).padStart(2, "0")}.md`),
      `# Artifact ${i}\n\nArchitecture summary report ${i} with benchmark observations.\n`,
    )
  }

  await fs.writeFile(path.join(codemodeDir, "bench-auto.js"), "return { state: { n: 1 } }\n")
  await fs.writeFile(
    path.join(sessionCodemodeDir, "bench-workflow.js"),
    "// Bench workflow\nconst value = Math.max(1, 2)\nreturn { ok: true, value }\n",
  )

  const sampleSecretFile = path.join(projectsRoot, "secret-sample.txt")
  await fs.writeFile(
    sampleSecretFile,
    "API_KEY=bench-secret-value-0001\nOTHER_KEY=plain-value\nSECONDARY=bench-secret-value-0002\n",
  )

  return { sampleSecretFile }
}

const GIT_ENV = {
  PATH: "/usr/bin:/bin",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "bench",
  GIT_AUTHOR_EMAIL: "bench@example.invalid",
  GIT_COMMITTER_NAME: "bench",
  GIT_COMMITTER_EMAIL: "bench@example.invalid",
}

const runGit = async (args: ReadonlyArray<string>) => {
  const proc = Bun.spawn(["git", ...args], { env: GIT_ENV, stdin: "ignore", stdout: "ignore", stderr: "pipe" })
  const code = await proc.exited

  if (code !== 0) {
    const err = await new Response(proc.stderr).text()
    throw new Error(`git ${args.join(" ")} exited ${code}: ${err}`)
  }
}

const initGitRepo = async (dir: string, index: number) => {
  const name = `p${String(index).padStart(2, "0")}`
  await runGit(["init", "-q", "-b", "main", dir])
  await runGit(["-C", dir, "commit", "-q", "--allow-empty", "-m", "init"])

  if (index < PROJECT_COUNT - ARCHIVED_PROJECT_COUNT) {
    await runGit(["-C", dir, "remote", "add", "origin", `https://github.com/bench/${name}.git`])

    if (index === 0) {
      await runGit(["-C", dir, "remote", "add", "upstream", `https://github.com/bench-org/${name}.git`])
    }
  }
}

export const seedWorkspace = async (options: {
  readonly vibestHome: string
  readonly homeDir: string
  readonly projectsRoot: string
}): Promise<BenchFixture> => {
  const { vibestHome, homeDir, projectsRoot } = options
  await fs.mkdir(vibestHome, { recursive: true, mode: 0o700 })
  await fs.mkdir(homeDir, { recursive: true, mode: 0o700 })
  await fs.mkdir(projectsRoot, { recursive: true })

  const projectDirs: Array<string> = []

  for (let i = 0; i < PROJECT_COUNT; i++) {
    const dir = path.join(projectsRoot, `p${String(i).padStart(2, "0")}`)
    await fs.mkdir(dir, { recursive: true })
    projectDirs.push(await fs.realpath(dir))
  }

  await Promise.all(projectDirs.map((dir, index) => initGitRepo(dir, index)))

  const realVibestHome = await fs.realpath(vibestHome)
  const realHomeDir = await fs.realpath(homeDir)
  const realProjectsRoot = await fs.realpath(projectsRoot)

  const primaryWorktreePath = path.join(realProjectsRoot, "p00-wt")
  await runGit(["-C", projectDirs[0]!, "worktree", "add", "-q", "-b", "bench-wt", primaryWorktreePath])
  const primaryWorktreeDir = await fs.realpath(primaryWorktreePath)

  const managedBase = path.join(realVibestHome, "worktrees", "p00")
  await fs.mkdir(managedBase, { recursive: true })
  const managedWorktrees: Array<string> = []

  for (const leaf of ["ab12", "cd34"]) {
    const target = path.join(managedBase, leaf)
    await runGit(["-C", projectDirs[0]!, "worktree", "add", "-q", "-d", target])
    managedWorktrees.push(await fs.realpath(target))
  }

  await fs.writeFile(path.join(realVibestHome, "identity.json"), `${JSON.stringify(BENCH_IDENTITY)}\n`, {
    mode: 0o600,
  })

  const now = Date.now()
  await writeModelsCatalog(realVibestHome, now)

  const rng = mulberry32(0x56494245)
  const dbPath = path.join(realVibestHome, "vibest.db")
  const sqliteLayer = SqliteClient.layer({ filename: dbPath, disableWAL: true, ...SQL_NAMES })
  const baseStores = Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer)

  const storesLayer = Layer.mergeAll(
    IssueStore.layer,
    AttentionStore.layer,
    AutomationStore.layer,
    WorkflowStore.layer,
  ).pipe(
    Layer.provideMerge(baseStores),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provide(HarnessStates.layer),
    Layer.provide(Config.testLayer()),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provide(Harnesses.layer),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(Layer.succeed(Identity.Service, BENCH_IDENTITY)),
    Layer.provideMerge(sqliteLayer),
  )

  const seeded = await Effect.runPromise(
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const { sql } = yield* Database.Service
      const projectStore = yield* ProjectStore.Service
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      const issueStore = yield* IssueStore.Service
      const attentionStore = yield* AttentionStore.Service
      const automationStore = yield* AutomationStore.Service
      const workflowStore = yield* WorkflowStore.Service

      const createdProjectIds = yield* bus.transaction(
        Effect.gen(function* () {
          const ids = []

          for (let i = 0; i < projectDirs.length; i++) {
            const dir = projectDirs[i]!
            const name = `p${String(i).padStart(2, "0")}`

            const url =
              i === 0
                ? `https://github.com/bench-org/${name}.git`
                : i < PROJECT_COUNT - ARCHIVED_PROJECT_COUNT
                  ? `https://github.com/bench/${name}.git`
                  : undefined

            ids.push(yield* projectStore.createProject(dir, [{ path: dir, url }]))
          }

          return ids
        }),
      )

      const primaryProjectId = createdProjectIds[0]!
      const mutationProjectId = createdProjectIds[PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 1]!
      let timestamp = now - 30 * 24 * 60 * 60 * 1000

      const tick = (delta = 100) => {
        timestamp += delta

        return timestamp
      }

      const activeSpec = (index: number) => {
        const projectIndex = index < 20 ? 0 : 1 + ((index - 20) % (PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 2))
        const projectId = createdProjectIds[projectIndex]!

        const directory =
          projectIndex === 0 && index >= 12 && index < 20 ? primaryWorktreeDir : projectDirs[projectIndex]!

        return { projectIndex, projectId, directory }
      }

      const namedSessions = yield* bus.transaction(
        Effect.gen(function* () {
          const ids = []

          for (let i = 0; i < ACTIVE_SESSION_COUNT; i++) {
            const { projectId, directory } = activeSpec(i)
            const id = yield* sessionStore.newSessionId
            const createdAt = tick(500)
            const isOpenExec = i === 3 || i === 10 || i === 11 || i % 4 === 0
            const harnessSessionId = activeHarnessSessionId(i)

            const inserted = yield* sessionStore.insertSession(
              {
                id,
                agent: "general",
                name: `Active session ${i}`,
                harnessId: BENCH_HARNESS,
                provider: null,
                model: null,
                harnessSessionId,
                runtime: BENCH_RUNTIME,
                terminal: { id: `term-active-${i}` },
                status: isOpenExec ? "working" : "idle",
                startedAt: createdAt + 10,
                exitedAt: null,
                executionState: isOpenExec ? "open" : "completed",
                executionPromptedAt: createdAt + 20,
                createdAt,
                lastActiveAt: createdAt + 50,
              },
              projectId,
              {
                cwd: directory,
                task: `Task for active session ${i}: ${makeParagraph(rng, 2)}`,
                ...(i >= 12 && i < 20 && { parentSessionId: ids[0] }),
              },
            )

            if (inserted !== true) return yield* Effect.die(`active session ${i} not inserted`)
            yield* sessionStore.patchLive(id, {
              ready: createdAt + 15,
              pid: 40_000 + i,
              integration: { version: "0.0.8", protocol: 93 },
            })
            ids.push(id)
          }

          return ids
        }),
      )

      const sessions = {
        get: namedSessions[0]!,
        richLog: namedSessions[1]!,
        transcript: namedSessions[2]!,
        sendTarget: namedSessions[3]!,
        markSeen: namedSessions[4]!,
        linkFrom: namedSessions[5]!,
        linkTo: namedSessions[6]!,
        unlinkTo: namedSessions[7]!,
        inboxEmpty: namedSessions[8]!,
        inboxWait: namedSessions[9]!,
        hook: namedSessions[10]!,
        workflowCreator: namedSessions[11]!,
      }

      yield* bus.transaction(
        Effect.gen(function* () {
          yield* sessionStore.linkSessions(
            [
              {
                from: { environmentId: BENCH_IDENTITY.id, sessionId: sessions.linkFrom },
                to: { environmentId: BENCH_IDENTITY.id, sessionId: sessions.linkTo },
              },
            ],
            { type: "user" },
          )

          yield* inboxStore.sendOnce(sessions.inboxWait, "Pending message kept ready for inbox.wait benchmark.", {
            type: "session",
            environmentId: BENCH_IDENTITY.id,
            sessionId: sessions.get,
          })

          for (let i = 0; i < 150; i++) {
            const sent = yield* inboxStore.sendOnce(
              sessions.richLog,
              `Rich log message ${i}: ${makeParagraph(rng, 2)}`,
              { type: "session", environmentId: BENCH_IDENTITY.id, sessionId: sessions.get },
            )

            if (sent?.row !== undefined) {
              yield* inboxStore.setInboxStatus(sessions.richLog, [sent.row.id], "delivered", undefined, 1)
            }
          }
        }),
      )

      const archivedCount = TOTAL_SESSION_COUNT - ACTIVE_SESSION_COUNT
      let extraMessagesRemaining = TARGET_MESSAGE_COUNT - TOTAL_SESSION_COUNT - 151
      const batchSize = 150

      for (let start = 0; start < archivedCount; start += batchSize) {
        const end = Math.min(start + batchSize, archivedCount)

        yield* bus.transaction(
          Effect.gen(function* () {
            for (let i = start; i < end; i++) {
              const projectIndex = i % PROJECT_COUNT
              const projectId = createdProjectIds[projectIndex]!
              const directory = projectDirs[projectIndex]!
              const id = yield* sessionStore.newSessionId
              const createdAt = tick(250)

              const inserted = yield* sessionStore.insertSession(
                {
                  id,
                  agent: i % 5 === 0 ? "explorer" : "general",
                  name: `Archived session ${i}`,
                  harnessId: BENCH_HARNESS,
                  provider: null,
                  model: null,
                  harnessSessionId: `conv-arch-${i}`,
                  runtime: BENCH_RUNTIME,
                  terminal: { id: `term-arch-${i}` },
                  status: "idle",
                  startedAt: createdAt + 10,
                  exitedAt: createdAt + 100,
                  executionState: "completed",
                  executionPromptedAt: createdAt + 20,
                  createdAt,
                  lastActiveAt: createdAt + 90,
                },
                projectId,
                { cwd: directory, task: `Archived task ${i}: ${makeParagraph(rng, 2)}` },
              )

              if (inserted !== true) return yield* Effect.die(`archived session ${i} not inserted`)

              const remainingSessions = archivedCount - i

              const extraForSession =
                extraMessagesRemaining <= 0
                  ? 0
                  : Math.min(extraMessagesRemaining, Math.ceil(extraMessagesRemaining / remainingSessions))

              if (extraForSession > 0) {
                const sentIds: Array<number> = []

                for (let m = 0; m < extraForSession; m++) {
                  const sent = yield* inboxStore.sendOnce(
                    id,
                    `Inter-agent update ${i}-${m}: ${makeParagraph(rng, 2)}`,
                    { type: "session", environmentId: BENCH_IDENTITY.id, sessionId: sessions.get },
                  )

                  if (sent?.row !== undefined) sentIds.push(sent.row.id)
                }

                if (sentIds.length > 0) yield* inboxStore.setInboxStatus(id, sentIds, "delivered", undefined, 1)
                extraMessagesRemaining -= extraForSession
              }

              yield* sessionStore.archive(id)
            }
          }),
        )
      }

      const issueStatuses = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "canceled"] as const
      let featuredIssueId = ""

      yield* bus.transaction(
        Effect.gen(function* () {
          for (let i = 0; i < ISSUE_COUNT; i++) {
            const projectId =
              i < 350 ? primaryProjectId : createdProjectIds[1 + (i % (PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 2))]!

            const linked =
              projectId === primaryProjectId
                ? [
                    { environmentId: BENCH_IDENTITY.id, sessionId: namedSessions[i % 10]! },
                    { environmentId: BENCH_IDENTITY.id, sessionId: namedSessions[(i + 1) % 10]! },
                  ]
                : []

            const created = yield* issueStore.create(
              projectId,
              {
                title: `Issue ${i + 1}: improve path ${i % 17}`,
                status: issueStatuses[i % issueStatuses.length]!,
                sessions: linked,
                artifacts: i % 3 === 0 ? [`artifacts/art-${String(i % 5).padStart(2, "0")}.md`] : [],
              },
              { type: "user" },
            )

            if (i === 0) featuredIssueId = created.issueId
          }
        }),
      )

      let attentionUiId = ""

      yield* bus.transaction(
        Effect.gen(function* () {
          for (let i = 0; i < OPEN_ATTENTION_COUNT + RESOLVED_ATTENTION_COUNT; i++) {
            const projectId =
              i < 40 ? primaryProjectId : createdProjectIds[1 + (i % (PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 2))]!

            const opened = yield* attentionStore.open(
              projectId,
              projectId === primaryProjectId ? namedSessions[i % 10] : undefined,
              {
                summary: `Attention item ${i + 1}: confirm decision for task ${i + 1}`,
                ...(i === 0 && { ui: { type: "a2ui", source: 'root = Text("Approve release?")' } }),
              },
              { type: "user" },
            )

            if (i === 0) attentionUiId = opened.attentionId

            if (i >= OPEN_ATTENTION_COUNT) {
              yield* attentionStore.resolve(projectId, { attentionId: opened.attentionId }, { type: "user" })
            }
          }
        }),
      )

      yield* bus.transaction(
        Effect.gen(function* () {
          for (let i = PROJECT_COUNT - ARCHIVED_PROJECT_COUNT; i < PROJECT_COUNT; i++) {
            yield* projectStore.setArchived(createdProjectIds[i]!, true)
          }
        }),
      )

      const futureDue = now + 24 * 60 * 60 * 1000
      let automationGetId = ""
      let automationUpdateId = ""
      let automationRunNowId = ""

      const AutomationId = Schema.String.pipe(Schema.brand("Automation.ID"))
      const SessionSelector = Schema.String.pipe(Schema.brand("Session.Selector"))
      const decodeAutomationId = Schema.decodeUnknownSync(AutomationId)
      const decodeSessionSelector = Schema.decodeUnknownSync(SessionSelector)

      for (let i = 0; i < AUTOMATION_COUNT; i++) {
        const projectId =
          i < 10 ? primaryProjectId : createdProjectIds[1 + (i % (PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 2))]!

        const id = decodeAutomationId(`aut_000000000000bench${String(i).padStart(9, "0")}`)
        const isCode = i === 2 || i % 2 === 0

        yield* automationStore.create({
          id,
          projectId,
          actor: { type: "user" },
          name: `bench-automation-${i}`,
          trigger: { type: "every", every: "24 hours" },
          timeZone: "UTC",
          action: isCode
            ? { type: "code", codeFile: "bench-auto.js", code: "return { state: { n: 1 } }" }
            : { type: "prompt", prompt: `Check progress ${i}` },
          target: isCode
            ? null
            : {
                type: "send",
                sessionId: decodeSessionSelector(sessions.sendTarget),
              },
          nextDueAt: futureDue + i * 60_000,
          expiresAt: null,
          eventPosition: null,
          timeCreated: now - (AUTOMATION_COUNT - i) * 1000,
          timeUpdated: now - (AUTOMATION_COUNT - i) * 1000,
        })

        if (i >= 15) yield* automationStore.pause(id, now)

        if (i === 0) automationGetId = id

        if (i === 1) automationUpdateId = id

        if (i === 2) automationRunNowId = id
      }

      const workflowRunId = "wfr_000000000000bench000000001"
      yield* workflowStore.insertRun({
        id: workflowRunId,
        creatorSessionId: sessions.workflowCreator,
        code: "// Seeded workflow\nreturn { ok: true }\n",
      })

      for (let s = 0; s < 3; s++) {
        const stepId = `wfs_000000000000bench00000000${s + 1}`
        yield* workflowStore.insertStep({
          id: stepId,
          workflowRunId,
          key: `step:${s}`,
          sessionId: namedSessions[s]!,
          outputSchema: null,
        })
        yield* workflowStore.endStep(stepId, { status: "completed", output: JSON.stringify({ step: s }) })
      }

      yield* workflowStore.endRun(workflowRunId, { status: "completed", output: JSON.stringify({ ok: true }) })

      const [counts] = yield* sql<{
        projects: number
        sessions: number
        activeSessions: number
        messages: number
        issues: number
        automations: number
        attention: number
        events: number
      }>`SELECT
          (SELECT count(*) FROM project) AS projects,
          (SELECT count(*) FROM session) AS sessions,
          (SELECT count(*) FROM session WHERE ended_at IS NULL) AS active_sessions,
          (SELECT count(*) FROM inbox) AS messages,
          (SELECT count(*) FROM issue) AS issues,
          (SELECT count(*) FROM automation) AS automations,
          (SELECT count(*) FROM attention) AS attention,
          (SELECT count(*) FROM event) AS events`

      return {
        primaryProjectId,
        mutationProjectId,
        sessions,
        issueId: featuredIssueId,
        attentionUiId,
        automationGetId,
        automationUpdateId,
        automationRunNowId,
        workflowRunId,
        counts: counts!,
      }
    }).pipe(Effect.provide(storesLayer), Effect.scoped),
  )

  const files = await seedProjectFiles(
    realProjectsRoot,
    realVibestHome,
    seeded.primaryProjectId,
    seeded.sessions.workflowCreator,
  )

  await writeClaudeTranscript(realHomeDir, projectDirs[0]!, "bench-transcript-1")

  return {
    identityId: BENCH_IDENTITY.id,
    primaryProjectId: seeded.primaryProjectId,
    primaryProjectDir: projectDirs[0]!,
    primaryWorktreeDir,
    primaryRemoteIdentity: "github.com/bench/p00",
    managedWorktrees,
    mutationProjectId: seeded.mutationProjectId,
    mutationProjectDir: projectDirs[PROJECT_COUNT - ARCHIVED_PROJECT_COUNT - 1]!,
    sampleSecretFile: files.sampleSecretFile,
    sessions: seeded.sessions,
    issueId: seeded.issueId,
    attentionUiId: seeded.attentionUiId,
    automationGetId: seeded.automationGetId,
    automationUpdateId: seeded.automationUpdateId,
    automationRunNowId: seeded.automationRunNowId,
    workflowRunId: seeded.workflowRunId,
    credentialActivateId: "",
    counts: seeded.counts,
  }
}
