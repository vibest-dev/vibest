import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { AutomationGroup } from "@vibest/protocol/groups/automation"
import { SessionGroup } from "@vibest/protocol/groups/session"
import { SchemaAST } from "effect"

import { graderEnv, isolationDeny, isolationProfile, seatbeltCommand, seatbeltProfile } from "../src/isolate.ts"
import { parsePiTranscript, parseRequestCounts, redactSecrets } from "../src/metrics.ts"
import {
  checksForRun,
  classifyGraderOutput,
  combineGrades,
  REMOTE_PROJECT_MERGE,
  REMOTE_PROJECT_PROMPT,
  REMOTE_PROJECT_SEED,
} from "../src/remote-project.ts"
import { renderHtmlReport, renderMarkdownReport } from "../src/report.ts"
import { ALL_STORIES, computeExpectedReconciliation, FORBIDDEN_HINT_PATTERNS } from "../src/stories.ts"
import { reReviewAttempts, storyPassed, parseAutomationPage, parseSessionPage, worldSettled } from "../src/team.ts"
import type { SuiteReport } from "../src/types.ts"

describe("@vibest/eval zero-hint real user stories", () => {
  it("reads sessions in the shape the session list answers with", () => {
    const [success] = SessionGroup.endpoints["session.list"].success

    assert.ok(success !== undefined && SchemaAST.isObjects(success.ast))
    assert.deepStrictEqual(
      success.ast.propertySignatures.map((property) => property.name),
      ["data", "cursor", "environments"],
    )
    assert.throws(() => parseSessionPage(JSON.stringify({ sessions: [] })))
  })

  it("reads automations in the shape automation ls answers with", () => {
    const [success] = AutomationGroup.endpoints["automation.list"].success

    assert.ok(success !== undefined && SchemaAST.isObjects(success.ast))
    assert.deepStrictEqual(
      success.ast.propertySignatures.map((property) => property.name),
      ["data", "cursor"],
    )

    const page = parseAutomationPage(
      JSON.stringify({
        data: [
          {
            automationId: "aut_000000000001Automation0000",
            action: { type: "code", code: "return 1" },
            trigger: { type: "every", every: "5 minutes" },
            status: "active",
            runCount: 1,
          },
        ],
        cursor: {},
      }),
    )

    assert.strictEqual(page.data[0]?.action.type, "code")
    assert.strictEqual(page.cursor.next, undefined)
    assert.throws(() => parseAutomationPage("[]"))
  })

  it("enforces zero CLI, MCP, CodeMode, or Automation command hints in every user story prompt", () => {
    assert.strictEqual(ALL_STORIES.length, 5)

    const remote = ALL_STORIES.find((story) => story.id === "S5")
    assert.strictEqual(remote?.promptTemplate, REMOTE_PROJECT_PROMPT)
    assert.notInclude(REMOTE_PROJECT_PROMPT, REMOTE_PROJECT_SEED)
    assert.notInclude(REMOTE_PROJECT_PROMPT, REMOTE_PROJECT_MERGE)
    assert.notInclude(REMOTE_PROJECT_PROMPT, "ProjectRemoved")
    assert.notInclude(REMOTE_PROJECT_PROMPT, "812")

    for (const story of ALL_STORIES) {
      for (const forbidden of FORBIDDEN_HINT_PATTERNS) {
        assert.isFalse(
          forbidden.test(story.promptTemplate),
          `Story ${story.id} (${story.slug}) leaked forbidden command hint matching ${String(forbidden)}: ${story.promptTemplate}`,
        )
      }
    }
  })

  it("computes deterministic cent-exact ground truth for the 8-region settlement reconciliation story", () => {
    const expected = computeExpectedReconciliation()
    assert.strictEqual(expected.totalTransactions, 960)
    assert.deepStrictEqual(expected.breached, [
      {
        service: "fx-quote",
        failedCount: 32,
        failedUsd: 891.2,
        thresholdUsd: 600,
        owner: "@suqing",
      },
      {
        service: "payout-ach",
        failedCount: 24,
        failedUsd: 1114.8,
        thresholdUsd: 800,
        owner: "@guanyu",
      },
    ])
  })

  it("parses Pi jsonl transcripts, vibestd HTTP logs, and redacts bearer/API secrets", () => {
    const sampleJsonl = [
      JSON.stringify({
        type: "message",
        message: {
          role: "assistant",
          usage: { input: 1200, output: 180, cacheRead: 4000, reasoning: 50, totalTokens: 5380 },
          content: [
            { type: "thinking", thinking: "Checking configured MCP servers with token sk-secret1234567890abcd" },
            {
              type: "toolCall",
              id: "call_1",
              name: "bash",
              arguments: { command: "cat /tmp/skills/mcp/SKILL.md && vibest mcp ls && vibest mcp exec 'return 1'" },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          content: [{ type: "text", text: "Authorization: Bearer super_secret_token_value_12345" }],
        },
      }),
    ].join("\n")

    const httpRequests = parseRequestCounts(
      JSON.stringify({
        data: [
          { method: "GET", route: "/api/mcp", status: 200, count: 1 },
          { method: "POST", route: "/api/experimental/mcp/server/:server/resource/read", status: 200, count: 3 },
          { method: "POST", route: "/api/experimental/codemode/execute", status: 200, count: 2 },
          { method: "GET", route: "/api/server/ping", status: 200, count: 9 },
        ],
        cursor: {},
      }),
    )

    const parsed = parsePiTranscript([sampleJsonl], httpRequests, ["tool_1_out.txt"])

    assert.strictEqual(parsed.metrics.assistantTurns, 1)
    assert.strictEqual(parsed.metrics.mcpSkillRead, true)
    assert.strictEqual(parsed.metrics.mcpListCalls, 1)
    assert.strictEqual(parsed.metrics.codeModeExecCalls, 1)
    assert.strictEqual(parsed.metrics.totalTokens, 5380)
    assert.strictEqual(parsed.metrics.httpMcpCalls, 4)
    assert.strictEqual(parsed.metrics.httpCodeModeCalls, 2)
    assert.strictEqual(parsed.metrics.httpRequestsTotal, 6)
    assert.notInclude(parsed.turns[0]!.thinking, "sk-secret1234567890abcd")
    assert.include(parsed.turns[0]!.toolCalls[0]!.resultPreview ?? "", "Bearer [REDACTED]")
    assert.include(redactSecrets('{"apiKey":"abc123456789"}'), "[REDACTED]")

    const dummySuite: SuiteReport = {
      startedAt: "2026-11-26T20:00:00.000Z",
      finishedAt: "2026-11-26T20:01:00.000Z",
      durationMs: 60_000,
      harness: "pi",
      agent: "general",
      provider: "tcpa",
      model: "glm-5.4",
      storiesPassed: 1,
      storiesTotal: 1,
      requiredChecksPassed: 1,
      requiredChecksTotal: 1,
      totalTokens: 5380,
      totalInputTokens: 1200,
      totalOutputTokens: 180,
      totalCacheReadTokens: 4000,
      stories: [
        {
          id: "S1",
          slug: "hono-jwt-auth",
          title: "Sample",
          personaGoal: "Goal",
          prompt: "Prompt",
          groundTruthSummary: "GT",
          sessionId: "12345678-0000-0000-0000-000000000000",
          finalState: "completed",
          durationMs: 60_000,
          passed: true,
          requiredPassed: 1,
          requiredTotal: 1,
          bonusPassed: 0,
          bonusTotal: 0,
          checks: [{ id: "S1.ok", label: "ok", passed: true, required: true, evidence: "pass" }],
          metrics: parsed.metrics,
          childSessionIds: [],
          reReviewAttempts: 0,
          attentionRequests: 0,
          replyText: "Done",
          turns: parsed.turns,
          httpRequests,
        },
      ],
    }

    assert.include(renderMarkdownReport(dummySuite), "# Vibest Real User-Story Evaluation Report")
    assert.include(renderHtmlReport(dummySuite), "Vibest Real User-Story Benchmark Report")
    assert.include(renderMarkdownReport(dummySuite), "children=`0`")
  })

  it("waits for every session in the world, not the root session going idle", () => {
    const entry = { sessionId: "entry", state: "open", execution: null }

    assert.strictEqual(worldSettled([entry], "entry"), false)

    const idleDone = { sessionId: "entry", state: "open", execution: { outcome: "completed" } }
    const openChild = { sessionId: "child", state: "open", execution: { outcome: null } }

    assert.strictEqual(worldSettled([idleDone, openChild], "entry"), false)

    const finished = [idleDone, { sessionId: "child", state: "open", execution: { outcome: "completed" } }]

    assert.strictEqual(worldSettled(finished, "entry"), true)
    assert.strictEqual(reReviewAttempts([{ id: "rev", messages: 3 }], new Set(["rev", "entry"])), 2)

    const refused = { sessionId: "child", state: "open", execution: { outcome: "not_started" } }

    assert.strictEqual(worldSettled([{ ...entry, execution: { outcome: "completed" } }, refused], "entry"), true)
  })

  it("tells a missing ProjectRemoved from a grader that did not run", () => {
    const report = (status: string, ...failureMessages: ReadonlyArray<string>) =>
      JSON.stringify({ testResults: [{ assertionResults: [{ status, failureMessages }] }] })

    const failed = report("failed", "AssertionError: expected [ Array(1) ] to deeply equal")
    const wrong = classifyGraderOutput(1, failed, 'AssertionError\n-   "ProjectRemoved prj_000000000011RemoteProject1"')
    assert.strictEqual(wrong.kind, "wrong")
    assert.strictEqual(wrong.intended, true)
    assert.strictEqual(classifyGraderOutput(1, failed, "FAIL ProjectRemoved follows SessionEnded").intended, undefined)
    assert.strictEqual(classifyGraderOutput(0, report("passed"), "").kind, "pass")
    assert.strictEqual(classifyGraderOutput(0, report("skipped"), "").kind, "setup")
    assert.strictEqual(classifyGraderOutput(1, JSON.stringify({ testResults: [] }), "Tests 1 failed").kind, "setup")
    const slow = report("failed", "Error: Test timed out in 30000ms.")
    assert.strictEqual(classifyGraderOutput(1, slow, "Tests  1 failed (1)").kind, "timeout")
    assert.strictEqual(classifyGraderOutput(124, "", "").kind, "timeout")
  })

  it("hides the checkout and then allows the built CLI", () => {
    const dist = "/Users/dinq/.vibest/worktrees/vibest/d9a2/packages/cli/dist"
    const profile = seatbeltProfile(["/Users/dinq/.vibest", "/Volumes/SSD/GitHub/vibest-dev/vibest"], [dist])
    const denyIndex = profile.indexOf('(deny file-read* (subpath "/Users/dinq/.vibest"))')
    const allowIndex = profile.indexOf(`(allow file-read* (subpath "${dist}"))`)
    assert.isAtLeast(denyIndex, 0)
    assert.isBelow(denyIndex, allowIndex)
    assert.strictEqual(profile.startsWith("(version 1)\n(allow default)\n"), true)

    assert.deepStrictEqual(seatbeltCommand("/tmp/seatbelt.sb", ["hc", "server", "start"]), [
      "sandbox-exec",
      "-f",
      "/tmp/seatbelt.sb",
      "hc",
      "server",
      "start",
    ])
    assert.deepStrictEqual(seatbeltCommand("/tmp/seatbelt.sb", ["vibest", "server", "start"]), [
      "sandbox-exec",
      "-f",
      "/tmp/seatbelt.sb",
      "vibest",
      "server",
      "start",
    ])
    assert.deepStrictEqual(seatbeltCommand(undefined, ["git", "status"]), ["git", "status"])

    const other = "/private/tmp/other-worktree"

    const deny = isolationDeny({
      homeVibest: "/Users/dinq/.vibest",
      primaryCheckout: "/Volumes/SSD/GitHub/vibest-dev/vibest",
      repoRoot: other,
    })

    assert.ok(deny.includes(other))
    assert.strictEqual(
      Object.hasOwn(
        graderEnv({ PATH: "/usr/bin", HOME: "/Users/dinq", GITHUB_TOKEN: "sekret", VIBEST_HOME: "/x" }),
        "GITHUB_TOKEN",
      ),
      false,
    )
    assert.strictEqual(graderEnv({ PATH: "/usr/bin", GITHUB_TOKEN: "sekret" }).PATH, "/usr/bin")
    assert.strictEqual("VIBEST_HOME" in graderEnv({ PATH: "/bin", VIBEST_HOME: "/x" }), false)
  })

  it("a timeout is not a pass, and any passing tree is", () => {
    assert.strictEqual(storyPassed("timeout", 2, 2), false)
    assert.strictEqual(storyPassed("completed", 2, 2), true)
    const timedOut = checksForRun("timeout", { kind: "pass", evidence: "grader passed" })
    assert.strictEqual(
      timedOut.every((check) => check.passed),
      false,
    )
    assert.strictEqual(
      combineGrades([
        { kind: "wrong", evidence: "missing" },
        { kind: "pass", evidence: "ok" },
      ]).kind,
      "pass",
    )
    assert.strictEqual(
      combineGrades([
        { kind: "wrong", evidence: "untouched seed" },
        { kind: "timeout", evidence: "slow" },
      ]).kind,
      "timeout",
    )
  })
})

describe("isolate stories on the sandbox path", () => {
  const fakeVibest = async (script: string) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-eval-caller-"))
    const cli = path.join(dir, "vibest")
    await fs.writeFile(cli, `#!/bin/sh\n${script}\n`, { mode: 0o755 })

    return cli
  }

  const world = { PATH: process.env.PATH, HOME: process.env.HOME }

  it("denies the calling session's project folder and scratchpad though the world env carries no VIBEST_ key", async () => {
    const project = "prj_evalcaller0001"
    const folder = path.join(os.tmpdir(), "vibest-eval-projects", project)
    const cli = await fakeVibest(`[ "$2" = project.current ] || exit 9; printf '{"directory":"%s"}' "${folder}"`)
    const profile = await isolationProfile(world, { ...world, VIBEST_SESSION_ID: "ses_caller", VIBEST_CLI_PATH: cli })
    const scratchpad = path.join(os.tmpdir(), `vibest-${os.userInfo().uid}`, project, "scratchpad")

    assert.include(profile, `(deny file-read* (subpath "${path.resolve(scratchpad)}"))`)
    assert.include(profile, `(deny file-read* (subpath "${path.resolve(folder)}"))`)
  })

  it("fails the story with the reason when the calling session is known but project.current fails", async () => {
    const cli = await fakeVibest("echo 'vibestd is not running' >&2; exit 1")

    const refused = await isolationProfile(world, {
      ...world,
      VIBEST_SESSION_ID: "ses_caller",
      VIBEST_CLI_PATH: cli,
    }).then(
      () => undefined,
      (error: Error) => error.message,
    )

    assert.match(refused ?? "", /project\.current exited 1: vibestd is not running/)
  })
})
