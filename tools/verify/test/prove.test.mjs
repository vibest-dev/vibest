import { describe, expect, test } from "bun:test"

import {
  buildCommands,
  formatReport,
  goTestNames,
  isNonCode,
  isTestFile,
  outcome,
  planNeeds,
  rustTestNames,
  scanChanges,
  verdict,
  waiver,
  withInlineTests,
} from "../src/prove.mjs"

describe("prove classification and inline Rust tests", () => {
  test("recognizes TypeScript, Go, Rust, and desktop play test files and ignores non-code docs", () => {
    expect(isTestFile("packages/core/test/git.test.ts")).toBe(true)
    expect(isTestFile("packages/ui/test/design.test.tsx")).toBe(true)
    expect(isTestFile("packages/runtime-rex/test/unit/protocol.test.ts")).toBe(true)
    expect(isTestFile("apps/vibest-mobile/test/connect.test.tsx")).toBe(true)
    expect(isTestFile("apps/push-relay/test/relay.test.ts")).toBe(true)
    expect(isTestFile("packages/core/fixtures/push-sealed.json")).toBe(true)
    expect(isTestFile("apps/vibest-herdr-app-layout/src/shared/github.test.ts")).toBe(true)
    expect(isTestFile("tools/oxlint/source/no-comments.test.mjs")).toBe(true)
    expect(isTestFile("tools/verify/test/prove.test.mjs")).toBe(true)
    expect(isTestFile("e2e/test/workflows.test.ts")).toBe(true)
    expect(isTestFile("go/update/replace_test.go")).toBe(true)
    expect(isTestFile("go/cli/testdata/argv_parity.jsonl")).toBe(true)
    expect(isTestFile("packages/desktop/crates/state/src/folder_chooser/tests.rs")).toBe(true)
    expect(isTestFile("packages/desktop/crates/client/tests/window/sidebar.rs")).toBe(true)
    expect(isTestFile("packages/desktop/features/changes/scripts/seen-after-staging.json")).toBe(true)
    expect(isTestFile("packages/desktop/scripts/test-page.mjs")).toBe(true)
    expect(isTestFile("packages/core/src/harness.ts")).toBe(false)
    expect(isTestFile("packages/desktop/crates/state/src/evidence.rs")).toBe(false)

    expect(isNonCode("docs/features/desktop.md")).toBe(true)
    expect(isNonCode(".agents/rules/way-of-working.md")).toBe(true)
    expect(isNonCode("README.md")).toBe(true)
    expect(isNonCode("skills/a2ui/SKILL.md")).toBe(false)
    expect(isNonCode("packages/core/src/harness.ts")).toBe(false)
  })

  test("preserves inline Rust test modules with attributes between #[cfg(test)] and mod tests", () => {
    const base = "pub fn broken() -> i32 {\n    1\n}\n"

    const head = [
      "pub fn broken() -> i32 {",
      "    2",
      "}",
      "",
      "#[cfg(test)]",
      '#[allow(clippy::unwrap_used, reason = "fixture")]',
      "mod tests {",
      "    use super::broken;",
      "",
      "    #[test]",
      "    fn returns_two() {",
      "        assert_eq!(broken(), 2);",
      "    }",
      "}",
      "",
    ].join("\n")

    const merged = withInlineTests(base, head)

    expect(merged).toContain("    1\n")
    expect(merged).toContain("fn returns_two()")
    expect(merged).not.toContain("    2\n}")
    expect(rustTestNames(head)).toEqual(["returns_two"])
  })

  test("ignores earlier #[cfg(test)] item declarations and finds the trailing inline test module", () => {
    const base = [
      "#[cfg(test)]",
      "mod testing;",
      "",
      "pub fn val() -> i32 { 1 }",
      "",
      "#[cfg(test)]",
      "mod tests {",
      "    #[test]",
      "    fn old() { assert_eq!(super::val(), 1); }",
      "}",
      "",
    ].join("\n")

    const head = base
      .replace("1 }", "2 }")
      .replace("fn old() { assert_eq!(super::val(), 1); }", "fn fixed() { assert_eq!(super::val(), 2); }")

    const merged = withInlineTests(base, head)

    expect(merged).toContain("pub fn val() -> i32 { 1 }")
    expect(merged).toContain("fn fixed()")
    expect(merged).not.toContain("fn old()")
  })

  test("returns null when production code follows an inline Rust test module", () => {
    const head = ["#[cfg(test)]", "mod tests {", "    #[test]", "    fn a() {}", "}", "", "pub fn after() {}"].join(
      "\n",
    )

    expect(withInlineTests("", head)).toBeNull()
  })

  test("extracts Go test names and builds per-file TS and grouped Go/Rust commands", () => {
    expect(goTestNames("func TestAlpha(t *testing.T) {}\nfunc helper() {}\nfunc TestBeta(t *testing.T) {}\n")).toEqual([
      "TestAlpha",
      "TestBeta",
    ])

    const files = new Map([
      ["packages/core/test/a.test.ts", ""],
      ["packages/ui/test/b.test.tsx", ""],
      ["go/update/replace_test.go", "func TestShadow(t *testing.T) {}\n"],
      [
        "packages/desktop/crates/state/src/evidence.rs",
        "fn fix() {}\n#[cfg(test)]\nmod tests {\n#[tokio::test(start_paused = true)]\nasync fn catches() {}\n}\n",
      ],
    ])

    const baseFiles = new Map([
      [
        "packages/desktop/crates/state/src/evidence.rs",
        "fn bug() {}\n#[cfg(test)]\nmod tests {\n#[test]\nfn old() {}\n}\n",
      ],
    ])

    const scanned = scanChanges(
      [
        { status: "M", filePath: "packages/core/src/x.ts" },
        { status: "M", filePath: "packages/core/test/a.test.ts" },
        { status: "M", filePath: "packages/ui/test/b.test.tsx" },
        { status: "M", filePath: "go/update/shadow.go" },
        { status: "M", filePath: "go/update/replace_test.go" },
        { status: "M", filePath: "packages/desktop/crates/state/src/evidence.rs" },
      ],
      (filePath) => baseFiles.get(filePath) ?? "",
      (filePath) => files.get(filePath) ?? "",
      (filePath) =>
        filePath === "packages/desktop/crates/state/src/lib.rs" || filePath === "packages/ui/vitest.config.ts",
    )

    expect(scanned.code).toBe(true)
    const commands = buildCommands(scanned.runs)

    expect(commands.map((command) => command.argv)).toEqual([
      [
        "bun",
        "./node_modules/vitest/vitest.mjs",
        "run",
        "--config",
        "@vibest/vitest/config",
        "packages/core/test/a.test.ts",
      ],
      ["bun", "./node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.ts", "packages/ui/test/b.test.tsx"],
      ["go", "test", "-v", "-count=1", "-run", "^(TestShadow)$", "./update"],
      [
        "cargo",
        "test",
        "--locked",
        "--all-features",
        "--manifest-path",
        "crates/state/Cargo.toml",
        "--lib",
        "--",
        "catches",
      ],
    ])

    expect(planNeeds(scanned.runs, scanned.code)).toEqual({ node: true, go: true, rust: true, play: false })
  })
})

describe("prove outcomes, verdicts, waivers, and report", () => {
  test("distinguishes real test failures from compile and load errors across runners", () => {
    expect(outcome("vitest", 1, " Tests  1 failed | 2 passed (3)\n")).toBe("failed")
    expect(outcome("vitest", 1, " Error: Failed to resolve import '../src/new.ts'\n Tests  no tests\n")).toBe("broken")
    expect(outcome("vitest", 0, " Tests  3 passed (3)\n")).toBe("passed")
    expect(outcome("vitest", 0, " Tests  no tests\n")).toBe("none")

    expect(outcome("bun", 1, "(fail) catches bug\n 0 pass\n 1 fail\n")).toBe("failed")
    expect(outcome("bun", 1, "error: Cannot find module '../src/new.ts'\n")).toBe("broken")
    expect(outcome("bun", 0, " 2 pass\n 0 fail\n")).toBe("passed")

    expect(outcome("go", 1, "=== RUN   TestShadow\n--- FAIL: TestShadow (0.00s)\nFAIL\n")).toBe("failed")
    expect(outcome("go", 1, "=== RUN   TestNil\npanic: nil pointer dereference\nFAIL\n")).toBe("failed")
    expect(outcome("go", 1, "# pkg\n./a_test.go:4: undefined: NewFn\nFAIL pkg [build failed]\n")).toBe("broken")
    expect(outcome("go", 0, "=== RUN   TestShadow\n--- PASS: TestShadow (0.00s)\nPASS\n")).toBe("passed")
    expect(outcome("go", 0, "testing: warning: no tests to run\nPASS\n")).toBe("none")

    expect(outcome("rust", 101, "test evidence::tests::finds ... FAILED\nerror: test failed\n")).toBe("failed")
    expect(
      outcome("rust", 101, "error[E0425]: cannot find function `new_fn`\nerror: could not compile `vibest-state`\n"),
    ).toBe("broken")
    expect(outcome("rust", 0, "test result: ok. 2 passed; 0 failed;\n")).toBe("passed")
    expect(outcome("rust", 0, "test result: ok. 0 passed; 0 failed;\n")).toBe("none")

    expect(outcome("play", 1, '  not so: any(.elements[]; .key == "seen")\nfailed: captures/a\n')).toBe("failed")
    expect(outcome("play", 1, "jq: error: Could not open file missing.json\nfailed: captures/a\n")).toBe("broken")
    expect(outcome("play", 0, "features/changes/scripts/seen.json\n")).toBe("passed")
  })

  test("computes verdict and parses Prove: N/A waivers", () => {
    expect(verdict([])).toBe("no_tests")
    expect(verdict([{ result: "broken" }, { result: "failed" }])).toBe("proven")
    expect(verdict([{ result: "passed" }])).toBe("not_proven")
    expect(verdict([{ result: "passed" }, { result: "broken" }])).toBe("unprovable")
    expect(verdict([{ result: "broken" }])).toBe("unprovable")

    expect(waiver("Fix colour.\n\n- Prove: N/A: visual colour change only\n")).toBe("visual colour change only")
    expect(waiver("<!-- Prove: N/A: template -->\nProve: N/A:\n")).toBeNull()
  })

  test("names unjudged files and waiver reasons in the report", () => {
    const unprovable = formatReport(
      "unprovable",
      [
        {
          title: "vitest: packages/core/test/new.test.ts",
          files: ["packages/core/test/new.test.ts"],
          result: "broken",
          output: "Cannot find module",
        },
      ],
      null,
    )

    expect(unprovable).toContain("Could not judge: `packages/core/test/new.test.ts`")
    expect(unprovable).toContain("Prove: N/A: <why>")

    const waived = formatReport("no_tests", [], "only a colour token changed")

    expect(waived).toContain("author's reason: only a colour token changed")
  })
})
