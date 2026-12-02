import path from "node:path"

import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"

import {
  CLI_BIN,
  FORBIDDEN_FALLBACK,
  ParityFixture,
  ParityFixtureLive,
  RUST_BIN,
  TIMEOUT,
  assertMutatingPair,
  assertParityCases,
  envFor,
  runBinary,
} from "./rust-cli-parity-helper.ts"

layer(ParityFixtureLive, { excludeTestServices: true, timeout: TIMEOUT })(
  "Real-environment Effect CLI vs Rust CLI Wave 5.1b parity",
  (it) => {
    it.effect(
      "matches byte-for-byte on Wave 5.1b project, mcp, mcp auth, automation, and machine add commands natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture

          yield* assertParityCases([
            ["project", "search", "parity"],
            ["project", "search", "parity", "--kind", "memories"],
            ["project", "search", "parity", "--kind", "artifacts"],
            { args: ["project", "search", "parity"], cwd: "outside", label: "project search outside repo" },
            ["project", "add", "."],
            { args: ["project", "add", "."], cwd: "outside", label: "project add outside repo" },
            {
              args: ["project", "add", "."],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "project add forbidden",
            },
            {
              args: ["project", "create", "/tmp/x", "--from", "/tmp/y"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "project create forbidden",
            },
            {
              args: ["project", "move", "/tmp/old"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "project move forbidden",
            },
            ["project", "move", "/nonexistent/old/repo"],
            ["project", "archive", "prj_missing1234"],
            {
              args: ["project", "archive", "prj_missing1234"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "project archive forbidden",
            },
            ["project", "unarchive", "prj_missing1234"],
            {
              args: ["project", "unarchive", "prj_missing1234"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "project unarchive forbidden",
            },
            ["project", "clone", "https://example.invalid/repo.git", "--machine", "unknown"],
            ["mcp", "add", "srv"],
            ["mcp", "add", "srv", "--url", "https://example.com", "--", "echo", "hi"],
            ["mcp", "add", "srv", "--command", "echo", "--", "echo"],
            {
              args: ["mcp", "add", "srv", "--url", "https://example.com"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "mcp add forbidden",
            },
            ["mcp", "search", "issue"],
            ["mcp", "read", "missing-server", "skill://missing/doc"],
            ["mcp", "call", "missing-server"],
            ["mcp", "call", "missing-server", "tool", "not-json"],
            ["mcp", "call", "missing-server", "tool", "[1,2]"],
            ["mcp", "call", "missing-server.tool", "{}"],
            ["mcp", "call", "missing-server", "tool"],
            ["mcp", "exec"],
            ["mcp", "exec", "   "],
            ["mcp", "exec", "return 1;", "--input", "{bad"],
            ["mcp", "exec", "return input.n + 1;", "--input", '{"n":41}'],
            ["mcp", "exec", "return null;"],
            ["mcp", "auth", "start", "missing-server"],
            ["mcp", "auth", "complete", "missing-server", "code_1", "--state", "s1"],
            ["mcp", "auth", "set-token", "missing-server", "tok_1", "--scope", "read"],
            ["mcp", "auth", "logout", "missing-server"],
            {
              args: ["mcp", "auth", "start", "missing-server"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "mcp auth start forbidden",
            },
            ["automation", "create", "job"],
            ["automation", "create", "job", "--every", "5m", "--cron", "* * * * *", "--prompt", "hi"],
            ["automation", "create", "job", "--event-server", "gh", "--prompt", "hi"],
            [
              "automation",
              "create",
              "job",
              "--every",
              "5m",
              "--session",
              "ses_1",
              "--agent",
              "general",
              "--prompt",
              "hi",
            ],
            ["automation", "create", "job", "--every", "5m"],
            ["automation", "create", "job", "--every", "5m", "--code", "return null;", "--args", "{bad"],
            ["automation", "get", "aut_missing"],
            ["automation", "run-now", "aut_missing"],
            {
              args: ["machine", "add", "mini", "user@host"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "machine add forbidden",
            },
            ["machine", "add", "BAD NAME!", "user@host"],
          ])

          const createArgs = [
            "automation",
            "create",
            "Wave 5.1b parity job",
            "--every",
            "1 hour",
            "--prompt",
            "ping",
            "--agent",
            "general",
          ]

          const [rustAutoRes, cliAutoRes] = yield* assertMutatingPair(createArgs, createArgs, "automation create")
          const rustAuto = JSON.parse(rustAutoRes.stdout) as { readonly id: string }
          const cliAuto = JSON.parse(cliAutoRes.stdout) as { readonly id: string }

          yield* assertParityCases([["automation", "get", rustAuto.id]])
          yield* assertMutatingPair(
            ["automation", "rm", rustAuto.id],
            ["automation", "rm", cliAuto.id],
            "automation rm cleanup",
          )

          const rustCloneDir = path.join(path.dirname(fixture.repo), "cloned-rust")
          const cliCloneDir = path.join(path.dirname(fixture.repo), "cloned-cli")
          const nativeEnv = envFor(fixture, undefined, true)
          const cliEnv = envFor(fixture, undefined, false)

          const runOutside = (bin: string, args: ReadonlyArray<string>, env: Readonly<Record<string, string>>) =>
            runBinary(bin, args, { cwd: fixture.outside, env })

          const [rustClone, cliClone] = yield* Effect.all([
            runOutside(RUST_BIN, ["project", "clone", fixture.repo, "--dir", rustCloneDir], nativeEnv),
            runOutside(CLI_BIN, ["project", "clone", fixture.repo, "--dir", cliCloneDir], cliEnv),
          ])

          assert.strictEqual(rustClone.code, 0, rustClone.stderr)
          assert.strictEqual(cliClone.code, 0, cliClone.stderr)
          assert.notInclude(rustClone.stderr, FORBIDDEN_FALLBACK)

          const rustCloned = JSON.parse(rustClone.stdout) as { readonly projectId: string; readonly directory: string }
          const cliCloned = JSON.parse(cliClone.stdout) as { readonly projectId: string; readonly directory: string }

          assert.strictEqual(rustCloned.directory, rustCloneDir)
          assert.strictEqual(cliCloned.directory, cliCloneDir)
          assert.isTrue(rustCloned.projectId.startsWith("prj_"))
          assert.deepStrictEqual(Object.keys(rustCloned), Object.keys(cliCloned))

          const rustArchive = yield* runOutside(RUST_BIN, ["project", "archive", rustCloned.projectId], nativeEnv)
          const rustUnarchive = yield* runOutside(RUST_BIN, ["project", "unarchive", rustCloned.projectId], nativeEnv)
          const cliArchive = yield* runOutside(CLI_BIN, ["project", "archive", rustCloned.projectId], cliEnv)
          const cliUnarchive = yield* runOutside(CLI_BIN, ["project", "unarchive", rustCloned.projectId], cliEnv)

          assert.strictEqual(rustArchive.code, 0, rustArchive.stderr)
          assert.strictEqual(rustUnarchive.code, 0, rustUnarchive.stderr)
          assert.deepStrictEqual(rustArchive, cliArchive, "project archive cloned parity mismatch")
          assert.deepStrictEqual(rustUnarchive, cliUnarchive, "project unarchive cloned parity mismatch")
        }),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on Wave 5.2b default, onboard, harness setup, and harness update natively without fallback",
      () =>
        assertParityCases([
          { args: [], label: "default non-interactive in repo" },
          { args: [], cwd: "outside", label: "default outside repo" },
          { args: [], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "default inside session" },
          { args: ["onboard"], label: "onboard non-interactive" },
          { args: ["onboard"], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "onboard inside session" },
          { args: ["harness", "setup"], label: "harness setup" },
          { args: ["harness", "setup", "nonexistent"], label: "harness setup unknown" },
          {
            args: ["harness", "setup"],
            env: { VIBEST_SESSION_ID: "ses_parity123" },
            label: "harness setup inside session",
          },
          { args: ["harness", "update"], label: "harness update non-interactive" },
          { args: ["harness", "update", "nonexistent"], label: "harness update unknown" },
          {
            args: ["harness", "update"],
            env: { VIBEST_SESSION_ID: "ses_parity123" },
            label: "harness update inside session",
          },
        ]),
      TIMEOUT,
    )
  },
)
