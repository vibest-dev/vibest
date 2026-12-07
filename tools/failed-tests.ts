import type { Reporter, TestModule } from "vitest/node"

const failedIn = (module: TestModule) => {
  const tests = [...module.children.allTests("failed")].map((test) => `${module.relativeModuleId} > ${test.fullName}`)

  return tests.length === 0 && module.state() === "failed" ? [module.relativeModuleId] : tests
}

export default class FailedTests implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>) {
    const failed = modules.flatMap(failedIn)

    if (failed.length > 0)
      process.stdout.write(`\nFailed tests (${failed.length}):\n${failed.map((name) => `  FAIL ${name}\n`).join("")}`)
  }
}
