import { CodeMode } from "@vibest/schema/codemode"
import { AmbiguousSession, NoCallingSession, Session, SessionNotFound } from "@vibest/schema/session"
import { Workflow } from "@vibest/schema/workflow"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"

const idParam = { workflowRunId: Schema.String.annotate({ description: "Workflow run id (wfr_…)" }) }

const RUN_ID = { name: "run", help: "The id that vibest workflow run printed (wfr_…)" }

const RUN_HELP = `Experimental: run a script from your codemode folder that gives tasks to agents. It returns at once; one message brings the result when the run has ended.

The script is JavaScript with await at the top level, and without files, network or shell. A comment on its first line is the title of the run. What it returns, a text or any JSON value, is the result.

  const output = await agent(prompt, options)

This starts one agent and gives its output. The options, all optional: title, agent, harness, provider, model and worktreeBase as in vibest run, and schema, a JSON Schema without if, not or contains: with it the output is a value of that form, without it a text. The call throws when the agent ends without an output, and the run fails unless the script catches it.

  // Review the open pull requests
  const REVIEW = { type: "object", required: ["verdict"], properties: { verdict: { enum: ["merge", "fix first"] } } }
  const rows = await Promise.all([1541, 1542].map(async (pr) => {
    try {
      const { verdict } = await agent("Review pull request #" + pr + ". Change nothing.", { title: "Review " + pr, schema: REVIEW })
      return "#" + pr + ": " + verdict
    } catch (error) {
      return "#" + pr + ": " + error.message
    }
  }))
  return rows.join("\\n")

An agent for several tasks remembers the earlier ones and takes one at a time:

  // Add the flag and have it reviewed
  const REVIEW = { type: "object", required: ["problems"], properties: { problems: { type: "array", items: { type: "string" } } } }
  const author = agent.start({ title: "Author" })
  const reviewer = agent.start({ title: "Reviewer", worktree: author })
  const work = await author.ask("Add the flag. Commit it and submit the branch.")
  const { problems } = await reviewer.ask("Review " + work, { schema: REVIEW })
  return problems.length === 0 ? work : await author.ask("Repair: " + problems.join("; "))

It starts with its first task and runs until the run has ended, so a limit on running agents (concurrency in vibest.json) needs room for all of them at once.

The option worktree, of agent() too, names an agent that has had a task: the new one works in its directory. Without it, an agent gets a new worktree only in a Git repository.

At most 8 agents work at once, the others wait; a run has at most 50. Date.now(), new Date() without a value and Math.random() are not available, because the script runs again after a restart of vibestd.`

const endpoints = HttpApiGroup.make("server.workflow").add(
  HttpApiEndpoint.post("experimental.workflow.run", "/api/experimental/workflow", {
    payload: Workflow.RunInput,
    success: Workflow.Run,
    error: [Forbidden, NoCallingSession, CodeMode.CodeFileNotFound, Workflow.InvalidWorkflow],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Run a script that gives tasks to agents, for the calling session", "agent", {
        here: "process",
        cli: {
          command: "workflow run",
          output: "object",
          brief: "Experimental: run a script that gives tasks to agents",
          about: RUN_HELP,
          args: ["codeFile"],
          fields: { codeFile: { name: "file", help: "The name of the script in your codemode folder" } },
        },
      }),
    ),
  HttpApiEndpoint.get("experimental.workflow.list", "/api/experimental/workflow", {
    query: {
      sessionId: Schema.optional(
        Session.Selector.annotate({ description: "The session that started the runs; default: the calling session" }),
      ),
      ...PageQuery,
    },
    success: Page("WorkflowRunPage", Workflow.Run),
    error: [Forbidden, NoCallingSession, SessionNotFound, AmbiguousSession, InvalidCursor],
  }).pipe(
    described("List the workflow runs a session started, without their outputs", "agent", {
      cli: {
        command: "workflow ls",
        output: "page",
        about:
          "Experimental: the runs of workflows a session started, newest first, without their outputs; vibest workflow get shows those",
        fields: {
          sessionId: {
            name: "session",
            help: "Only the runs this session started (ses_…); an agent's default: its own",
          },
          ...PAGE_FIELDS,
        },
      },
    }),
  ),
  HttpApiEndpoint.get("experimental.workflow.get", "/api/experimental/workflow/:workflowRunId", {
    params: idParam,
    success: Workflow.Run,
    error: [Forbidden, Workflow.WorkflowRunNotFound],
  }).pipe(
    described("Get one run of a workflow with its steps and their outputs", "agent", {
      cli: {
        command: "workflow get",
        output: "object",
        about: "Experimental: show a run of a workflow, its steps and their outputs as JSON",
        args: ["workflowRunId"],
        fields: { workflowRunId: RUN_ID },
      },
    }),
  ),
  HttpApiEndpoint.post("experimental.workflow.stop", "/api/experimental/workflow/:workflowRunId/stop", {
    params: idParam,
    success: Workflow.Run,
    error: [Forbidden, Workflow.WorkflowRunNotFound],
  }).pipe(
    described("Stop a run of a workflow and the agents that still work for it", "agent", {
      cli: {
        command: "workflow stop",
        output: "object",
        about: "Experimental: stop a run of a workflow and its working agents; their sessions stay",
        args: ["workflowRunId"],
        fields: { workflowRunId: RUN_ID },
      },
    }),
  ),
  HttpApiEndpoint.post("experimental.workflow.submit", "/api/experimental/workflow/submit", {
    payload: Workflow.SubmitInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, Workflow.InvalidWorkflowOutput, Workflow.NoOpenWorkflowStep],
  })
    .middleware(AgentMiddleware)
    .pipe(
      described("Submit the output of the caller's open step", "session", {
        here: "process",
        cli: {
          command: "workflow submit",
          output: "none",
          about:
            "Experimental: submit the output of your open step of a workflow. An output that does not fit is refused with its problems, so submit it again; an accepted one cannot be changed",
          args: ["output"],
          fields: {
            output: {
              help: "The output, as JSON when your task gives a JSON Schema, or - to read it from stdin",
              stdin: true,
              nonEmpty: false,
            },
          },
        },
      }),
    ),
)

export type WorkflowEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WorkflowGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "workflow",
      description:
        "Experimental: run a script that gives tasks to agents, list, read and stop runs, and submit the output of a step",
    }),
  )
