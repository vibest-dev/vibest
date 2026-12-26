# Workflows

A workflow is a script that gives tasks to agents. A step is one task and the output it waits for. An agent of a workflow
is an ordinary session, and it submits its output with a command: the end of a turn submits nothing.

## WF1. An agent submits the output of its step

`vibest workflow submit '<output>'`, or `-` to read it from stdin, submits the output of the calling session's open step and
prints nothing. A session has at most one open step, so the command names none. A step is open from the moment its task
has reached the agent; one whose task still waits behind a turn takes no output.

A step with a JSON Schema takes JSON that fits it. An output that does not fit is refused with `InvalidWorkflowOutput` and one
line per problem (`- verdict: Expected "merge" | "fix first"`), nothing is stored, and the agent may submit again. Fields
the schema does not name are kept, and `pattern` is not checked. A step without a schema takes any text, an empty one too.

A schema cannot use every keyword of JSON Schema. Not taken are `if` with `then` or `else`, `not`, `contains`,
`dependentRequired`, `dependentSchemas`, `unevaluatedItems`, `unevaluatedProperties` and `$dynamicRef`, a `$ref` to anything
but `#/$defs/<name>`, and objects or arrays inside `enum` and `const`.

An accepted output cannot be changed: a second one, or a call from a session with no open step, is refused with
`NoOpenWorkflowStep`.

## WF2. An agent of a workflow is reminded, and its starter is not disturbed

When a turn of the agent completes while its step is open, the agent receives one message that names the command. It comes
once per step.

The session that started the workflow receives none of the notices it would get about another subagent: that it exited, did
not start, failed or is blocked, or that its task did not arrive. This stays so after the step has ended. Another session
whose own message did not reach the agent still hears about that.

The plugin `vibest.report-reminder` ([G18](plugins.md)) sends no reminder about such an agent. While its step is open,
`vibest.idle-stop` ([G20](plugins.md)) neither stops nor archives it.

## WF3. An agent runs a script that gives tasks to agents

`vibest workflow run <file>` runs a script from the codemode folder of the calling session and prints the run at once.
`agent(prompt, options)` in the script starts an agent as `vibest run` does and gives its output. The options are
`title`, `agent`, `harness`, `provider`, `model`, `worktreeBase`, `worktree` (WF9)
and `schema`; the command's help has an example. When the script has returned and no agent works any more, the session
receives one message with the returned value and the number of steps, or with the error that ended the script and its
line.

A comment on the first line of the script is the title of the run. A script that cannot be parsed is refused with
`InvalidWorkflow` and starts nothing. A session of a run, and every session below it, starts no workflow.

## WF4. An agent without an output fails its call

A call throws in the script when its agent cannot start, does not take its task (because it is signed out, for example),
exits, is archived, ends a turn with an error, or for 24 hours neither works nor waits for the user. The message names
the agent and the reason. A script that catches it goes on without that output; otherwise the run fails, and the agents
that still work finish their steps first.

## WF5. A run goes on after a restart of vibestd

The script runs again from its start. A call it made before gets the stored output, or waits for the agent that has the
task already; no agent starts twice. So that it makes the same calls again, `Date.now()`, `new Date()` without a value and
`Math.random()` are not available. Changing the file changes nothing: the run keeps the script it was started with.

## WF6. A run has limits

8 agents of a run work at once, and a call for a ninth waits. A run has at most 50 agents. A script that computes for 30
seconds without waiting for an agent fails.

## WF7. A run can be read and stopped

`vibest workflow get <run>` prints the run with its steps, their outputs and errors, for the user and for a session of
the same project. The steps are in the order in which the script gave the tasks. `vibest workflow stop <run>` ends the
script and stops the agents that still work; their sessions stay, a task that has not reached its agent is taken back,
and a second stop changes nothing. The user may stop any run, a session only its own. The session that started the run
hears of a stop by the user, and archiving it stops its runs.

## WF8. An agent with nothing more to do is stopped

Five seconds after the turn in which an agent submitted its output, its program is stopped, as `vibest stop` does
([S66](sessions.md)), so that it holds no slot. An agent from `agent.start()` may get another task, so it is stopped
only when the run has ended too. Its session stays, and a message starts it again. An agent that was given other work
after its step is not stopped.

## WF9. An agent gets several tasks

`agent.start(options)` gives the script an agent for several tasks, and `.ask(prompt, { schema })` gives it one and
waits for the output. The agent starts with its first task, and a wrong option shows there. The next task is a message
to the same session, so it remembers the earlier ones. Tasks given at once are done one after the other. Each is a step
of its own in `vibest workflow get`, and after a restart of vibestd each gets its stored output like any other call.
Such an agent runs until the run has ended, so a limit on running harnesses
([S9](sessions.md#s9-a-limit-on-running-harnesses)) needs room for all of them at once.

The option `worktree` names an agent of the same script that has had a task: the new agent works in its directory, as
with `vibest run --worktree`. For an agent without a task the call throws `worktree: "Author" has not started; give it a
task first`.

## WF10. The runs a session started can be listed

`vibest workflow ls --session <id>` prints the runs of workflows that the session started, newest first, a page at a
time (`cursor.next`, `--limit`), for the user and for a session of the same project. Without `--session`, an agent gets
its own runs; the user has to name one. Each run is what `vibest workflow get` prints, without the output of the run and
of its steps.
