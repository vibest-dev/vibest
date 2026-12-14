import { assert, describe, it } from "@effect/vitest"
import type { ExecutionEnd } from "@vibest/core/database/rows"
import {
  type ExecutionRow,
  type Fact,
  type Input,
  type ProcessRow,
  type Transition,
  transition,
} from "@vibest/core/session/transition"

const S = "ses_aaaaaaaaaaaa0000000000000A"
const PROCESS: ProcessRow = { id: 2, harness: "pi", readyAt: 5 }
const USER = { type: "user" } as const

const row = (id: number, fields: Partial<ExecutionRow> = {}): ExecutionRow => ({
  id,
  process: 2,
  outcome: null,
  open: false,
  started: false,
  typed: null,
  reply: null,
  allocatedAt: 0,
  ...fields,
})

const completed: ExecutionEnd = { outcome: "completed", reply: "done" }

const ended = (fields: Partial<Extract<Input, { type: "ended" }>> = {}): Input => ({
  type: "ended",
  harness: "pi",
  end: completed,
  at: 50,
  needsReady: false,
  interruption: undefined,
  ...fields,
})

const closed = (fields: Partial<Extract<Input, { type: "closed" }>> = {}): Input => ({
  type: "closed",
  execution: 3,
  end: { outcome: "lost", failure: { message: "no end hook" } },
  interruption: undefined,
  ...fields,
})

const observed = (fields: Partial<Extract<Input, { type: "observed" }>> = {}): Input => ({
  type: "observed",
  state: "idle",
  needsReady: false,
  at: 100_000,
  confirmWithin: 8_000,
  hookGrace: 10_000,
  idleSeen: undefined,
  ...fields,
})

type Case = {
  readonly name: string
  readonly rows: ReadonlyArray<ExecutionRow>
  readonly process?: ProcessRow | undefined
  readonly input: Input
  readonly facts: ReadonlyArray<readonly [string, Fact["data"], number | undefined]>
  readonly verdict: Transition["verdict"]
}

const IGNORED = { kind: "ignored" } as const

const cases: ReadonlyArray<Case> = [
  {
    name: "typing from a process that is no longer the session's is ignored",
    rows: [],
    input: { type: "typed", text: "hi", at: 9, reporter: 1 },
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "typing with no text is ignored",
    rows: [],
    input: { type: "typed", text: "", at: 9 },
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "a person turn whose text is unknown opens and starts the next execution",
    rows: [row(1, { outcome: "completed" })],
    input: { type: "typed", text: undefined, at: 9 },
    facts: [
      ["session.execution.allocated", { sessionId: S, executionId: 2, processId: 2 }, 9],
      ["session.execution.started", { sessionId: S, executionId: 2, processId: 2 }, 9],
    ],
    verdict: { kind: "typed", execution: 2, allocated: true },
  },
  {
    name: "a person turn whose text is unknown while an execution is open changes nothing",
    rows: [row(1, { open: true })],
    input: { type: "typed", text: undefined, at: 9 },
    facts: [],
    verdict: { kind: "typed", execution: 1, allocated: false },
  },
  {
    name: "typing into an open execution records the input on it",
    rows: [row(1, { outcome: "completed" }), row(2, { open: true })],
    input: { type: "typed", text: "more", at: 9, reporter: 2 },
    facts: [["session.execution.input.typed", { sessionId: S, executionId: 2, typed: "more" }, undefined]],
    verdict: { kind: "typed", execution: 2, allocated: false },
  },
  {
    name: "typing with no open execution allocates the next one on the current process",
    rows: [row(1, { outcome: "completed" }), row(4, { outcome: "lost" })],
    input: { type: "typed", text: "go", at: 9 },
    facts: [["session.execution.allocated", { sessionId: S, executionId: 5, processId: 2, typed: "go" }, 9]],
    verdict: { kind: "typed", execution: 5, allocated: true },
  },
  {
    name: "typing into a session with no process allocates an execution with no process",
    rows: [],
    process: undefined,
    input: { type: "typed", text: "go", at: 9 },
    facts: [["session.execution.allocated", { sessionId: S, executionId: 1, typed: "go" }, 9]],
    verdict: { kind: "typed", execution: 1, allocated: true },
  },
  {
    name: "an end with no process is ignored",
    rows: [row(1, { open: true, started: true })],
    process: undefined,
    input: ended(),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "an end from another harness is ignored",
    rows: [row(1, { open: true, started: true })],
    input: ended({ harness: "claude" }),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "an end that needs a ready process before the process is ready is ignored unless that process reports it",
    rows: [row(1, { open: true, started: true })],
    process: { ...PROCESS, readyAt: null },
    input: ended({ needsReady: true, reporter: 1 }),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "an end the not yet ready process reports itself settles its execution",
    rows: [row(1, { open: true, started: true })],
    process: { ...PROCESS, readyAt: null },
    input: ended({ needsReady: true, reporter: 2 }),
    facts: [["session.execution.completed", { sessionId: S, executionId: 1, reply: "done" }, 50]],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "an unkeyed end from an older process is ignored",
    rows: [row(1, { open: true, started: true })],
    input: ended({ reporter: 1 }),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "an end naming an execution that does not exist is not accepted",
    rows: [row(1, { open: true, started: true })],
    input: ended({ execution: 7 }),
    facts: [],
    verdict: { kind: "unaccepted" },
  },
  {
    name: "a second end of a settled execution is a duplicate while another is open",
    rows: [row(1, { outcome: "completed" }), row(2, { open: true })],
    input: ended({ execution: 1 }),
    facts: [],
    verdict: { kind: "duplicate", active: true },
  },
  {
    name: "a named end of the open execution settles it as current",
    rows: [row(1, { outcome: "completed" }), row(2, { open: true, started: true })],
    input: ended({ execution: 2, reporter: 1 }),
    facts: [["session.execution.completed", { sessionId: S, executionId: 2, reply: "done" }, 50]],
    verdict: { kind: "ended", execution: 2, current: true },
  },
  {
    name: "a named end after vibest gave the execution up as lost records it on that execution, not as current",
    rows: [row(1, { outcome: "lost" }), row(2, { open: true })],
    input: ended({ execution: 1 }),
    facts: [["session.execution.completed", { sessionId: S, executionId: 1, reply: "done" }, 50]],
    verdict: { kind: "ended", execution: 1, current: false },
  },
  {
    name: "an unkeyed end repeating the last settled execution's reply is a duplicate",
    rows: [row(1, { outcome: "completed", reply: "done" })],
    input: ended(),
    facts: [],
    verdict: { kind: "duplicate", active: false },
  },
  {
    name: "an unkeyed end with no open execution and a new reply is unmatched",
    rows: [row(1, { outcome: "completed", reply: "earlier" })],
    input: ended(),
    facts: [],
    verdict: { kind: "unmatched" },
  },
  {
    name: "an unkeyed end with an empty reply never counts as a duplicate",
    rows: [row(1, { outcome: "completed", reply: "" })],
    input: ended({ end: { outcome: "completed", reply: "" } }),
    facts: [],
    verdict: { kind: "unmatched" },
  },
  {
    name: "an unkeyed end is unmatched while an earlier execution of the process is unresolved",
    rows: [row(1, { outcome: "lost" }), row(2, { open: true, started: true })],
    input: ended(),
    facts: [],
    verdict: { kind: "unmatched" },
  },
  {
    name: "an unkeyed end only looks at the current process's executions",
    rows: [row(1, { process: 1, outcome: "lost" }), row(2, { open: true, started: true })],
    input: ended(),
    facts: [["session.execution.completed", { sessionId: S, executionId: 2, reply: "done" }, 50]],
    verdict: { kind: "ended", execution: 2, current: true },
  },
  {
    name: "an unkeyed end that needs readiness is not accepted for an execution never started nor typed",
    rows: [row(1, { open: true })],
    input: ended({ needsReady: true }),
    facts: [],
    verdict: { kind: "unaccepted" },
  },
  {
    name: "an unkeyed end that needs readiness settles a typed execution",
    rows: [row(1, { open: true, typed: "hi" })],
    input: ended({ needsReady: true }),
    facts: [["session.execution.completed", { sessionId: S, executionId: 1, reply: "done" }, 50]],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "a failed end keeps its failure",
    rows: [row(1, { open: true, started: true })],
    input: ended({ end: { outcome: "failed", failure: { message: "rate", kind: "limit", resetAt: 9 }, reply: "" } }),
    facts: [
      [
        "session.execution.failed",
        { sessionId: S, executionId: 1, failure: { message: "rate", kind: "limit", resetAt: 9 }, reply: "" },
        50,
      ],
    ],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "a failed end with no failure says failed",
    rows: [row(1, { open: true, started: true })],
    input: ended({ end: { outcome: "failed" } }),
    facts: [["session.execution.failed", { sessionId: S, executionId: 1, failure: { message: "failed" } }, 50]],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "an interrupted end names who interrupted that execution",
    rows: [row(1, { open: true, started: true })],
    input: ended({ end: { outcome: "interrupted", reply: "half" }, interruption: { execution: 1, actor: USER } }),
    facts: [["session.execution.interrupted", { sessionId: S, executionId: 1, reply: "half", actor: USER }, 50]],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "an interrupted end does not take the interrupter of another execution",
    rows: [row(1, { open: true, started: true })],
    input: ended({
      end: { outcome: "interrupted", failure: { message: "stopped" } },
      interruption: { execution: 9, actor: USER },
    }),
    facts: [["session.execution.interrupted", { sessionId: S, executionId: 1, reason: "stopped" }, 50]],
    verdict: { kind: "ended", execution: 1, current: true },
  },
  {
    name: "closing an execution that is not the open one does nothing",
    rows: [row(3, { outcome: "completed" }), row(4, { open: true })],
    input: closed(),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "closing with no open execution does nothing",
    rows: [row(3, { outcome: "lost" })],
    input: closed(),
    facts: [],
    verdict: IGNORED,
  },
  {
    name: "closing the open execution as lost records the observation and its failure",
    rows: [row(3, { open: true, started: true })],
    input: closed({ at: 70 }),
    facts: [
      [
        "session.execution.unresolved",
        { sessionId: S, executionId: 3, observation: "lost", failure: { message: "no end hook" } },
        70,
      ],
    ],
    verdict: { kind: "ended", execution: 3, current: true },
  },
  {
    name: "closing the open execution as not started records that observation",
    rows: [row(3, { open: true })],
    input: closed({ end: { outcome: "not_started" } }),
    facts: [["session.execution.unresolved", { sessionId: S, executionId: 3, observation: "not_started" }, undefined]],
    verdict: { kind: "ended", execution: 3, current: true },
  },
  {
    name: "closing the open execution as completed with an interrupter on record writes no actor",
    rows: [row(3, { open: true, started: true })],
    input: closed({ end: { outcome: "completed" }, interruption: { execution: 3, actor: USER } }),
    facts: [["session.execution.completed", { sessionId: S, executionId: 3 }, undefined]],
    verdict: { kind: "ended", execution: 3, current: true },
  },
  {
    name: "an observation with no open execution keeps what was seen and arms nothing",
    rows: [row(3, { outcome: "completed" })],
    input: observed({ idleSeen: { execution: 3, at: 1 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: { execution: 3, at: 1 } },
  },
  {
    name: "an idle session whose open execution never started nor was typed expires as not started once the confirm deadline passed",
    rows: [row(3, { open: true, allocatedAt: 92_000 })],
    input: observed(),
    facts: [],
    verdict: { kind: "expired", execution: 3, outcome: "not_started", idleSeen: undefined },
  },
  {
    name: "before the confirm deadline an unstarted execution arms the miss timer for the time left",
    rows: [row(3, { open: true, allocatedAt: 95_000 })],
    input: observed({ idleSeen: { execution: 2, at: 1 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: undefined, due: { timer: "miss", after: 3_000 } },
  },
  {
    name: "the confirm deadline counts from readiness when the process became ready after the execution was allocated",
    rows: [row(3, { open: true, allocatedAt: 80_000 })],
    process: { ...PROCESS, readyAt: 96_000 },
    input: observed(),
    facts: [],
    verdict: { kind: "watching", idleSeen: undefined, due: { timer: "miss", after: 4_000 } },
  },
  {
    name: "an unstarted execution on a harness that reports readiness does not expire before its process is ready",
    rows: [row(3, { open: true })],
    process: { ...PROCESS, readyAt: null },
    input: observed({ needsReady: true }),
    facts: [],
    verdict: { kind: "watching", idleSeen: undefined },
  },
  {
    name: "an unstarted execution the runtime reports working still expires as not started: status never accepts an execution",
    rows: [row(3, { open: true, allocatedAt: 1 })],
    input: observed({ state: "working" }),
    facts: [],
    verdict: { kind: "expired", execution: 3, outcome: "not_started", idleSeen: undefined },
  },
  {
    name: "a working session forgets the idleness it saw and arms nothing",
    rows: [row(3, { open: true, started: true })],
    input: observed({ state: "working", idleSeen: { execution: 3, at: 1 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: undefined },
  },
  {
    name: "a blocked session keeps the idleness it saw and arms nothing",
    rows: [row(3, { open: true, started: true })],
    input: observed({ state: "blocked", idleSeen: { execution: 3, at: 1 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: { execution: 3, at: 1 } },
  },
  {
    name: "a started execution first seen idle arms the hook grace from now",
    rows: [row(3, { open: true, started: true })],
    input: observed(),
    facts: [],
    verdict: { kind: "watching", idleSeen: { execution: 3, at: 100_000 }, due: { timer: "grace", after: 10_000 } },
  },
  {
    name: "a typed execution seen idle counts as worked and waits the hook grace",
    rows: [row(3, { open: true, typed: "hi" })],
    input: observed({ idleSeen: { execution: 3, at: 95_000 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: { execution: 3, at: 95_000 }, due: { timer: "grace", after: 5_000 } },
  },
  {
    name: "idleness seen for an earlier execution starts the grace again",
    rows: [row(3, { open: true, started: true })],
    input: observed({ idleSeen: { execution: 2, at: 1 } }),
    facts: [],
    verdict: { kind: "watching", idleSeen: { execution: 3, at: 100_000 }, due: { timer: "grace", after: 10_000 } },
  },
  {
    name: "a started execution idle for the whole hook grace with no end expires as lost (the status fallback)",
    rows: [row(3, { open: true, started: true })],
    input: observed({ idleSeen: { execution: 3, at: 90_000 } }),
    facts: [],
    verdict: { kind: "expired", execution: 3, outcome: "lost", idleSeen: { execution: 3, at: 90_000 } },
  },
]

describe("execution transition", () => {
  for (const c of cases)
    it(c.name, () => {
      const result = transition(S, c.rows, "process" in c ? c.process : PROCESS, c.input)
      assert.deepStrictEqual(
        result.facts.map((fact) => [fact.event.type, fact.data, fact.at]),
        c.facts.map(([type, data, at]) => [type, data, at]),
      )
      assert.deepStrictEqual(result.verdict, c.verdict)
    })
})
