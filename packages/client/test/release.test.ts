import { assert, describe, it } from "@effect/vitest"
import { viewCommand } from "@vibest/client/release"

describe("package manager dist-tags", () => {
  it("asks the manager that owns the install, with the same prefix and home as the install", () => {
    assert.deepStrictEqual(viewCommand("/opt/homebrew/lib/node_modules/@vibest/cli-darwin-arm64/bin/vibest", ""), {
      preferred: "/opt/homebrew/bin/npm",
      program: "npm",
      args: ["view", "@vibest/cli", "dist-tags", "--json", "--prefix", "/opt/homebrew"],
      env: {},
    })
    assert.deepStrictEqual(
      viewCommand("/Users/me/.bun/install/global/node_modules/@vibest/cli/bin/vibest", "/usr/bin"),
      {
        preferred: "/Users/me/.bun/bin/bun",
        program: "bun",
        args: ["pm", "view", "@vibest/cli", "dist-tags", "--json"],
        env: { BUN_INSTALL: "/Users/me/.bun" },
      },
    )
    assert.deepStrictEqual(
      viewCommand(
        "/Users/me/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest",
        "/usr/bin",
      ),
      {
        preferred: "/Users/me/Library/pnpm/pnpm",
        program: "pnpm",
        args: ["view", "@vibest/cli", "dist-tags", "--json"],
        env: {
          PNPM_HOME: "/Users/me/Library/pnpm",
          PATH: "/Users/me/Library/pnpm/bin:/Users/me/Library/pnpm:/usr/bin",
        },
      },
    )
    assert.deepStrictEqual(
      viewCommand(
        "/Users/me/Library/pnpm/store/v11/links/@vibest/cli-darwin-arm64/0.1.0/node_modules/@vibest/cli-darwin-arm64/bin/vibest",
        "",
      ),
      {
        preferred: undefined,
        program: "pnpm",
        args: ["view", "@vibest/cli", "dist-tags", "--json"],
        env: {},
      },
    )
  })
})
