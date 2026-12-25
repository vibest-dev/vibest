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

The plugins `vibest.report-reminder` ([G18](plugins.md)) and `vibest.idle-stop` ([G20](plugins.md)) say nothing about such an
agent either, and `vibest.idle-stop` does not stop it while its step is open.
