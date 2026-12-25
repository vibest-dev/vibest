import { assert, describe, it } from "@effect/vitest"
import { checkToolCalls } from "@vibest/codemode/check"
import { CodeModeRuntime } from "@vibest/codemode/service"
import { Effect, type Schema } from "effect"

const PR_GATE = String.raw`
const { owner, repo, n, prompt } = input.args
const said = input.state?.said ?? ""
const OK = new Set(["success", "skipped", "neutral"])
const parse = (r) => (typeof r === "string" ? JSON.parse(r) : r)
const read = (method) => tools.github.pull_request_read({ method, owner, repo, pullNumber: n }).then(parse)
const pr = await read("get")
if (pr.state !== "open") return { done: true }
const runs = (await read("get_check_runs")).check_runs ?? []
const failed = runs.filter((c) => c.status === "completed" && !OK.has(c.conclusion))
const green = runs.some((c) => c.name === "check") && runs.every((c) => c.status === "completed")
const verdict = failed.length > 0 ? "failed" : green ? "green" : "running"
if (verdict === "running") return { state: { said: "" } }
const key = pr.head.sha + " " + verdict
if (key === said) return null
const text = verdict === "green"
  ? "PR #" + n + " is green. " + prompt
  : "PR #" + n + " failed:\n" + failed.map((c) => c.name + " " + c.conclusion).join("\n")
return { state: { said: key }, send: { prompt: text } }
`

const RUN_GATE = String.raw`
const { owner, repo, runId, prompt } = input.args
const r = await tools.github.actions_get({ method: "get_workflow_run", owner, repo, resource_id: String(runId) })
const run = (typeof r === "string" ? JSON.parse(r) : r).workflow_run
const line = "run " + runId + " " + run.status + " " + (run.conclusion ?? "")
console.log(line)
if (run.status === "completed") return { done: true, send: { prompt: line + "\n" + prompt } }
return { state: input.state ?? {} }
`

const PR_ARGS = { owner: "acme", repo: "app", n: 7, prompt: "Merge it." }
const RUN_ARGS = { owner: "acme", repo: "app", runId: 9, prompt: "Go on." }

const github =
  (answers: Readonly<Record<string, Schema.Json>>) => (server: string, tool: string, args?: Schema.Json) => {
    const { method } = args as { readonly method: string }

    return Effect.succeed(server === "github" ? JSON.stringify(answers[`${tool}.${method}`]) : null)
  }

const pullRequest = (state: string, checks: ReadonlyArray<Schema.JsonObject>) =>
  github({
    "pull_request_read.get": { state, head: { sha: "abc" } },
    "pull_request_read.get_check_runs": { check_runs: checks },
  })

const workflowRun = (status: string, conclusion: string | null) =>
  github({ "actions_get.get_workflow_run": { workflow_run: { status, conclusion } } })

const check = (name: string, status: string, conclusion: string | null) => ({ name, status, conclusion })

const cases = [
  {
    title: "a merged pull request ends the gate",
    code: PR_GATE,
    args: PR_ARGS,
    callTool: pullRequest("closed", []),
    value: { done: true },
  },
  {
    title: "running checks say nothing",
    code: PR_GATE,
    args: PR_ARGS,
    callTool: pullRequest("open", [check("lint", "in_progress", null)]),
    value: { state: { said: "" } },
  },
  {
    title: "green checks wake the session",
    code: PR_GATE,
    args: PR_ARGS,
    callTool: pullRequest("open", [check("lint", "completed", "skipped"), check("check", "completed", "success")]),
    value: { state: { said: "abc green" }, send: { prompt: "PR #7 is green. Merge it." } },
  },
  {
    title: "a head already reported stays silent",
    code: PR_GATE,
    args: PR_ARGS,
    state: { said: "abc green" },
    callTool: pullRequest("open", [check("check", "completed", "success")]),
    value: null,
  },
  {
    title: "a failed check is named",
    code: PR_GATE,
    args: PR_ARGS,
    callTool: pullRequest("open", [check("lint", "completed", "failure")]),
    value: { state: { said: "abc failed" }, send: { prompt: "PR #7 failed:\nlint failure" } },
  },
  {
    title: "a finished workflow run wakes the session",
    code: RUN_GATE,
    args: RUN_ARGS,
    callTool: workflowRun("completed", "success"),
    value: { done: true, send: { prompt: "run 9 completed success\nGo on." } },
  },
  {
    title: "a queued workflow run keeps its state",
    code: RUN_GATE,
    args: RUN_ARGS,
    callTool: workflowRun("queued", null),
    value: { state: {} },
  },
]

describe("scripts saved in automations", () => {
  for (const { title, code, args, state = null, callTool, value } of cases) {
    it.effect(title, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(checkToolCalls(code, [], ["vibest"]), [])
        const runtime = yield* CodeModeRuntime.make()
        const payload = { state, now: 1, runs: 0, args }
        const result = yield* runtime.execute({ code, callTool, bindings: { ...payload, input: payload } })

        assert.deepStrictEqual(result.outcome === "succeeded" ? result.value : result.error, value)
      }),
    )
  }
})
