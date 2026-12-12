import { assert, describe, it } from "@effect/vitest"
import { askedTags, tagIsMissing, versionFromView, viewCommand } from "@vibest/client/release"

describe("package manager version lookup", () => {
  it("asks each tag by name, the same way for npm, pnpm and bun", () => {
    assert.deepStrictEqual(askedTags("stable"), ["latest"])
    assert.deepStrictEqual(askedTags("beta"), ["latest", "beta"])
    assert.deepStrictEqual(
      viewCommand("/opt/homebrew/lib/node_modules/@vibest/cli-darwin-arm64/bin/vibest", "", "beta"),
      {
        preferred: "/opt/homebrew/bin/npm",
        program: "npm",
        args: ["view", "@vibest/cli@beta", "version", "--json", "--prefix", "/opt/homebrew"],
        env: {},
      },
    )
    assert.deepStrictEqual(
      viewCommand("/Users/me/.bun/install/global/node_modules/@vibest/cli/bin/vibest", "/usr/bin", "latest"),
      {
        preferred: "/Users/me/.bun/bin/bun",
        program: "bun",
        args: ["pm", "view", "@vibest/cli@latest", "version", "--json"],
        env: { BUN_INSTALL: "/Users/me/.bun" },
      },
    )
    assert.deepStrictEqual(
      viewCommand(
        "/Users/me/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest",
        "/usr/bin",
        "beta",
      ),
      {
        preferred: "/Users/me/Library/pnpm/pnpm",
        program: "pnpm",
        args: ["view", "@vibest/cli@beta", "version", "--json"],
        env: {
          PNPM_HOME: "/Users/me/Library/pnpm",
          PATH: "/Users/me/Library/pnpm/bin:/Users/me/Library/pnpm:/usr/bin",
        },
      },
    )
  })

  it("reads a version from the manager's json", () => {
    assert.strictEqual(versionFromView('"0.3.0-beta.10"\n'), "0.3.0-beta.10")
    assert.strictEqual(versionFromView('{"version":"0.2.0"}'), "0.2.0")
  })

  it("npm 11 exits 0 with no output when the tag is missing", () => {
    assert.isTrue(tagIsMissing(0, "", ""))
  })

  it("npm 11 says no match found for version when the tag is missing", () => {
    assert.isTrue(tagIsMissing(1, "", "No match found for version latest"))
  })

  it("pnpm 12 says no matching version when the tag is missing", () => {
    assert.isTrue(tagIsMissing(1, "", "No matching version found for @vibest/cli@latest"))
  })

  it("bun 1.4.5 says Dist-tag not found when the tag is missing", () => {
    assert.isTrue(tagIsMissing(1, '{"error":"Dist-tag not found","version":"@vibest/cli@beta"}', ""))
  })

  it("a registry failure is not a missing tag", () => {
    assert.isFalse(tagIsMissing(1, "", "ENOTFOUND registry.example"))
  })
})
