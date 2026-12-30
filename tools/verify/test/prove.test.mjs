import { describe, expect, test } from "bun:test"

import {
  formatReport,
  goOutcome,
  isNonCode,
  isTestFile,
  playOutcome,
  rustOutcome,
  scanChanges,
  verdict,
  vitestResults,
  waiver,
  withInlineTests,
} from "../src/prove.mjs"

describe("prove classification, Rust targets, and inline splicing", () => {
  test("recognizes only the five supported test kinds and ignores non-code docs", () => {
    expect(isTestFile("packages/core/test/git.test.ts")).toBe(true)
    expect(isTestFile("packages/ui/test/design.test.tsx")).toBe(true)
    expect(isTestFile("packages/runtime-rex/test/unit/protocol.test.ts")).toBe(true)
    expect(isTestFile("apps/vibest-mobile/test/connect.test.tsx")).toBe(true)
    expect(isTestFile("apps/push-relay/test/relay.test.ts")).toBe(true)
    expect(isTestFile("apps/vibest-herdr-app-layout/src/shared/github.test.ts")).toBe(true)
    expect(isTestFile("tools/oxlint/source/no-comments.test.mjs")).toBe(true)
    expect(isTestFile("go/update/replace_test.go")).toBe(true)
    expect(isTestFile("packages/desktop/crates/state/src/folder_chooser/tests.rs")).toBe(true)
    expect(isTestFile("packages/desktop/crates/client/tests/window/sidebar.rs")).toBe(true)
    expect(isTestFile("packages/desktop/features/changes/scripts/seen-after-staging.json")).toBe(true)

    expect(isTestFile("e2e/test/workflows.test.ts")).toBe(false)
    expect(isTestFile("packages/desktop/scripts/test-page.mjs")).toBe(false)
    expect(isTestFile("skills/skills_test.go")).toBe(false)
    expect(isTestFile("packages/core/src/harness.ts")).toBe(false)

    expect(isNonCode("docs/features/desktop.md")).toBe(true)
    expect(isNonCode(".agents/rules/way-of-working.md")).toBe(true)
    expect(isNonCode("skills/a2ui/SKILL.md")).toBe(false)
  })

  test("preserves inline Rust test modules with attributes and rejects mid-file modules", () => {
    const base = "pub fn broken() -> i32 {\n    1\n}\n"

    const head = [
      "pub fn broken() -> i32 {",
      "    2",
      "}",
      "",
      "#[cfg(test)]",
      '#[allow(clippy::unwrap_used, reason = "fixture")]',
      "mod tests {",
      "    #[test]",
      "    fn returns_two() { assert_eq!(super::broken(), 2); }",
      "}",
      "",
    ].join("\n")

    const merged = withInlineTests(base, head)

    expect(merged).toContain("    1\n")
    expect(merged).toContain("fn returns_two()")
    expect(merged).not.toContain("    2\n}")
    expect(withInlineTests("", "#[cfg(test)]\nmod tests {\n}\npub fn trailing() {}\n")).toBeNull()
  })

  test("groups Vitest per workspace, runs whole Rust targets, and marks moved Rust unit test files not judged", () => {
    const existingBase = new Set([
      "packages/desktop/crates/state/src/evidence.rs",
      "packages/desktop/crates/state/tests/logic/main.rs",
      "packages/desktop/features/files/src/preview.rs",
    ])

    const existingHead = new Set([
      ...existingBase,
      "packages/desktop/crates/state/src/lib.rs",
      "packages/desktop/features/files/src/lib.rs",
      "packages/desktop/features/files/src/preview/tests.rs",
      "packages/ui/vitest.config.ts",
    ])

    const scanned = scanChanges(
      [
        { status: "M", filePath: "packages/core/src/x.ts" },
        { status: "M", filePath: "packages/core/test/a.test.ts" },
        { status: "A", filePath: "packages/core/test/b.test.ts" },
        { status: "M", filePath: "go/update/shadow.go" },
        { status: "M", filePath: "go/update/replace_test.go" },
        { status: "M", filePath: "packages/desktop/crates/state/src/evidence.rs" },
        { status: "M", filePath: "packages/desktop/crates/state/tests/logic/automations.rs" },
        { status: "M", filePath: "packages/desktop/crates/client/tests/playing/mod.rs" },
        { status: "M", filePath: "packages/desktop/features/files/src/preview.rs" },
        { status: "A", filePath: "packages/desktop/features/files/src/preview/tests.rs" },
      ],
      (filePath) =>
        filePath.endsWith("evidence.rs") ? "fn bug() {}\n#[cfg(test)]\nmod tests {\n#[test]\nfn a() {}\n}\n" : "",
      (filePath) =>
        filePath.endsWith("evidence.rs") ? "fn fix() {}\n#[cfg(test)]\nmod tests {\n#[test]\nfn b() {}\n}\n" : "",
      (filePath) => existingBase.has(filePath),
      (filePath) => existingHead.has(filePath),
    )

    expect(scanned.code).toBe(true)
    expect(scanned.unjudged).toEqual([
      {
        file: "packages/desktop/features/files/src/preview/tests.rs",
        result: "none",
        detail: "new Rust unit test file cut off by restored base module",
      },
    ])

    expect(scanned.commands).toEqual([
      {
        runner: "vitest",
        dir: "packages/core",
        config: "@vibest/vitest/config",
        files: ["packages/core/test/a.test.ts", "packages/core/test/b.test.ts"],
      },
      {
        runner: "go",
        dir: "go",
        files: ["go/update/replace_test.go"],
        argv: ["go", "test", "-json", "-count=1", "./update"],
      },
      {
        runner: "rust",
        dir: "packages/desktop",
        files: ["packages/desktop/crates/state/src/evidence.rs"],
        argv: ["cargo", "test", "--locked", "--no-fail-fast", "--lib"],
      },
      {
        runner: "rust",
        dir: "packages/desktop",
        files: ["packages/desktop/crates/state/tests/logic/automations.rs"],
        argv: ["cargo", "test", "--locked", "--no-fail-fast", "--test", "logic"],
      },
    ])

    expect(scanned.needs).toEqual({ node: true, go: true, rust: true, play: false })
  })
})

describe("prove runner outcomes, verdicts, waivers, and report", () => {
  test("parses Vitest json report per file and separates load errors from assertion failures", () => {
    const report = JSON.stringify({
      testResults: [
        {
          name: "/repo/packages/core/test/a.test.ts",
          status: "failed",
          assertionResults: [
            { status: "failed", fullName: "catches bug", failureMessages: ["AssertionError: 1 !== 2"] },
          ],
        },
        {
          name: "/repo/packages/core/test/b.test.ts",
          status: "failed",
          message: "Cannot find module '../src/new.ts'",
          assertionResults: [],
        },
        {
          name: "/repo/packages/core/test/c.test.ts",
          status: "passed",
          assertionResults: [{ status: "passed", fullName: "ok", failureMessages: [] }],
        },
      ],
    })

    const results = vitestResults(
      "/repo",
      ["packages/core/test/a.test.ts", "packages/core/test/b.test.ts", "packages/core/test/c.test.ts"],
      report,
      "",
    )

    expect(results.map((entry) => [entry.file, entry.result])).toEqual([
      ["packages/core/test/a.test.ts", "failed"],
      ["packages/core/test/b.test.ts", "broken"],
      ["packages/core/test/c.test.ts", "passed"],
    ])
  })

  test("requires a Test name for go test -json failures and not-so lines for played scripts", () => {
    const goFail = [
      JSON.stringify({ Action: "run", Package: "p", Test: "TestShadow" }),
      JSON.stringify({ Action: "output", Package: "p", Test: "TestShadow", Output: "replace_test.go:10: wrong\n" }),
      JSON.stringify({ Action: "fail", Package: "p", Test: "TestShadow" }),
      JSON.stringify({ Action: "fail", Package: "p" }),
    ].join("\n")

    const goBuildFail = [
      JSON.stringify({ Action: "build-output", Output: "cli/server_test.go:2: undefined: replaceLockPath\n" }),
      JSON.stringify({ Action: "fail", Package: "p" }),
    ].join("\n")

    expect(goOutcome(1, goFail).result).toBe("failed")
    expect(goOutcome(1, goBuildFail).result).toBe("broken")
    expect(goOutcome(0, JSON.stringify({ Action: "pass", Package: "p", Test: "TestA" })).result).toBe("passed")
    expect(goOutcome(0, JSON.stringify({ Action: "pass", Package: "p" })).result).toBe("none")

    const rustFail = rustOutcome(
      101,
      "test evidence::tests::finds ... FAILED\nfailures:\n---- evidence::tests::finds stdout ----\nassertion failed\ntest other::ok ... ok\n",
    )

    expect(rustFail.result).toBe("failed")
    expect(rustFail.detail).toContain("assertion failed")
    expect(rustOutcome(101, "", "error[E0425]: cannot find\nerror: could not compile `vibest-state`\n").result).toBe(
      "broken",
    )
    expect(rustOutcome(0, "test result: ok. 2 passed; 0 failed;\n").result).toBe("passed")
    expect(rustOutcome(0, "test result: ok. 0 passed; 0 failed;\n").result).toBe("none")

    const playFail = playOutcome(1, '  not so: any(.elements[]; .key == "seen")\nrune: frame 1\nfailed: captures/a\n')

    expect(playFail.result).toBe("failed")
    expect(playFail.detail).toContain('not so: any(.elements[]; .key == "seen")')
    expect(playOutcome(1, "failed: captures/a\n").result).toBe("broken")
    expect(playOutcome(0, "features/changes/scripts/seen.json\n").result).toBe("passed")
  })

  test("computes verdict, parses waivers, and includes rerun guidance when failing", () => {
    expect(verdict([])).toBe("no_tests")
    expect(verdict([{ result: "none" }, { result: "failed" }])).toBe("proven")
    expect(verdict([{ result: "passed" }])).toBe("not_proven")
    expect(verdict([{ result: "passed" }, { result: "none" }])).toBe("unprovable")

    expect(waiver("- Prove: N/A: colour only\n")).toBe("colour only")
    expect(waiver("<!-- Prove: N/A: example -->\nProve: N/A:\n")).toBeNull()

    const failing = formatReport("no_tests", [], null)

    expect(failing).toContain("re-run failed jobs")
    expect(failing).toContain("Prove: N/A: <why>")

    const waived = formatReport("unprovable", [{ file: "a.rs", result: "none", detail: "cut off" }], "moved tests")

    expect(waived).toContain("author's reason: moved tests")
    expect(waived).not.toContain("re-run failed jobs")
  })
})
