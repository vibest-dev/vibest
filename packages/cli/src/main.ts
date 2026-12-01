#!/usr/bin/env bun
const [command, ...args] = process.argv.slice(2)

if (command === "hook") {
  const { hook } = await import("./hook.ts")
  process.exitCode = await hook(args)
} else {
  await import("./cli-main.ts")
}

export {}
