#!/usr/bin/env bun
const [group, command] = process.argv.slice(2)

if (group === "harness" && command === "hook") {
  const { hook } = await import("./hook.ts")
  process.exitCode = await hook(process.argv.slice(4))
} else {
  await import("./cli-main.ts")
}

export {}
